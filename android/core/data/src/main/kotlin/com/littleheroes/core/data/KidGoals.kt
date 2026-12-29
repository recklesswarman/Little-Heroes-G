package com.littleheroes.core.data

import com.littleheroes.core.contract.HabitGoals
import com.littleheroes.core.contract.LedgerIds
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import java.time.Instant
import java.time.LocalDate

/** What a kid does for days in a row to get a gift, in the order of the web's list. [key] is the server's name. */
enum class GoalHabit(internal val key: String) {
    BrushTeeth("brush_teeth"), DrinkWater("drink_water"), TidyToys("clean_toys"), HealthySnack("eat_healthy_snack"), MakeBed("make_bed"), Any("any")
}

/** A gift that a kid gets for days in a row. */
data class KidGoal(
    val itemId: String,
    /** The name of the gift. */
    val prize: String,
    val picture: String,
    /** Null for one that this app doesn't know. */
    val habit: GoalHabit?,
    val days: Int,
    val targetDays: Int,
    /** A day was missed, and the count starts again. */
    val isNewStart: Boolean = false,
    /** Its box, once the goal is reached. */
    val gift: Gift? = null,
)

/** The family's day, which changes at midnight while the tablet lies on the table. */
internal fun familyDay(clock: Flow<HouseholdClock>, now: () -> Instant): Flow<LocalDate> = combine(
    clock,
    flow {
        while (true) {
            emit(now())
            delay(60_000)
        }
    },
) { family, at -> at.atZone(family.zone).toLocalDate() }.distinctUntilChanged()

/** As pickableGoalHabits in src/services/habitGoals.js. */
internal fun habitsForGoals(chores: List<ParentChore>): List<GoalHabit> = GoalHabit.entries.filter { habit ->
    if (habit == GoalHabit.Any || habit == GoalHabit.BrushTeeth) return@filter true
    val names = if (habit == GoalHabit.HealthySnack) SNACKS else LedgerIds.getTaskAliasGroup(habit.key)
    val same = chores.filter { it.id in names }
    same.isNotEmpty() && same.none { it.schoolDaysOnly }
}

/**
 * The goals a kid still has something to do or to open for: a reached one first, then the one with the fewest days left.
 * [things] are what parents made, by ID.
 */
internal fun goalsOf(heroId: String, saved: Fields, things: Map<String, Pair<StudioKind, Fields>>, blockedTopics: List<String>, today: LocalDate): List<KidGoal> =
    saved["goals"].asFields().orEmpty().values.mapNotNull { it.asFields() }.mapNotNull { goal ->
        val itemId = goal.text("itemId") ?: return@mapNotNull null
        val kid = goal["kids"].asFields()?.get(heroId).asFields().orEmpty()
        if ((goal.text("heroId") ?: heroId) != heroId || kid["claimedAt"] != null) return@mapNotNull null
        val (kind, item) = things[itemId] ?: ((if (goal.text("kind") == "hq_furniture") StudioKind.Furniture else StudioKind.PetGear) to emptyMap())
        val name = item.text("name") ?: item.text("title") ?: goal.text("title") ?: return@mapNotNull null
        val isReached = kid["reachedAt"] != null
        val targetDays = (goal.number("targetDays") ?: 1).toInt().coerceIn(1, HabitGoals.MAX_DAYS)
        val done = (kid["days"] as? List<*>).orEmpty().filterIsInstance<String>().toSet()
        val carried = kid["carried"].asFields()?.let { HabitGoals.Carried((it.number("count") ?: 0).toInt(), it.text("day") ?: return@let null) }
        val days = HabitGoals.daysInARow(
            done, kid["waiting"].asFields().orEmpty().values.filterIsInstance<String>().toSet(), carried, isReached, targetDays, today.toString(),
        )
        KidGoal(
            itemId, name, item.itemPicture(), GoalHabit.entries.find { it.key == HabitGoals.goalHabitId(goal.text("habitId")) }, days, targetDays,
            isNewStart = days == 0 && (done.isNotEmpty() || carried != null),
            gift = if (isReached) (item + mapOf("id" to itemId, "name" to name)).toGift("goal_${heroId}_$itemId", kind, blockedTopics, isForGoal = true) else null,
        )
    }.sortedWith(compareBy({ it.gift == null }, { it.targetDays - it.days }))

private val SNACKS = listOf("eat_healthy_snack", "healthy_snack", "snack")
