package com.littleheroes.core.data

import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealRules
import com.littleheroes.core.contract.MealSettings
import com.littleheroes.core.contract.SchoolMenu
import com.littleheroes.core.contract.SchoolMenus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.io.IOException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.CoroutineContext

/** A week of a school's menu is about 700,000 characters: MealViewer sends what is in every dish along. */
internal const val MENU_CHARS = 6_000_000

internal class HouseholdMeals(
    private val documents: Documents,
    private val account: StateFlow<Account>,
    private val web: PublicWeb,
    private val background: CoroutineContext,
    private val now: () -> Instant,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : MealsRepository {
    override val plan = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}", PLAN)
            // The household always exists on the server, so nothing there means it hasn't loaded.
            .mapNotNull { seen -> seen.value?.let { MealRules.read(it[PLAN], now()) } }
    }

    override suspend fun addMeal(meal: Meal) = change { MealRules.withMeal(it, meal, now()) }
    override suspend fun removeMeal(id: String) = change { MealRules.withoutMeal(it, id, now()) }
    override suspend fun changeSettings(change: MealSettings.() -> MealSettings) = change { MealRules.withSettings(it, now(), change) }

    private suspend fun change(edit: (Any?) -> Any?) {
        val code = account.ready().householdCode
        heroErrors { documents.edit("households/$code", PLAN, edit) }
    }

    private class Kept(val at: Instant, val menu: SchoolMenu)

    private val menus = ConcurrentHashMap<Pair<String, LocalDate>, Kept>()

    override suspend fun schoolMenu(slug: String, from: LocalDate, isFresh: Boolean): SchoolMenu? {
        if (!SchoolMenus.isSlug(slug)) return null
        val kept = menus[slug to from]
        if (!isFresh && kept != null && Duration.between(kept.at, now()) < KEEP) return kept.menu
        val menu = ask(SchoolMenus.address(slug, from, from.plusDays(6)), SchoolMenus::fromMealViewer)
            ?: ask("$WEB_ORIGIN/api/meals/school?school=$slug&from=$from&days=7", SchoolMenus::fromServer)
        if (menu != null) menus[slug to from] = Kept(now(), menu)
        return menu ?: kept?.menu
    }

    private suspend fun ask(address: String, read: (JsonElement) -> SchoolMenu): SchoolMenu? = try {
        val answer = web.get(address)
        if (answer.status == 200) withContext(background) { (Json.parseToJsonElement(answer.text) as? JsonObject)?.let(read) } else null
    } catch (_: IOException) {
        null
    } catch (_: SerializationException) {
        null
    }

    private companion object {
        /** Where the web keeps it. */
        const val PLAN = "stateSnapshot.mealPlan"
        val KEEP: Duration = Duration.ofHours(3)
    }
}
