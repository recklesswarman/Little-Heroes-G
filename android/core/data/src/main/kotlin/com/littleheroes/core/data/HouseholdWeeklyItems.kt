package com.littleheroes.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime

/** The weekly shop items live on the server (functions-ledger/src/weeklyItems.ts). The app reads how far they are and calls the rest. */
internal class HouseholdWeeklyItems(
    documents: Documents,
    private val account: StateFlow<Account>,
    private val ledger: Ledger,
    /** The server's function that may draw. It has more time than the other one. */
    private val pictures: Ledger,
    private val session: ParentSession,
    scope: CoroutineScope,
    stopTimeoutMillis: Long,
) : WeeklyItemsRepository {
    override val overview = account.sharedLive(scope, stopTimeoutMillis) { home ->
        documents.watch("households/${home.householdCode}/ledger_config/weekly_items").map { it.value.toWeeklyOverview() }
    }

    override suspend fun save(before: WeeklySettings, after: WeeklySettings) {
        run(
            ledger, "saveWeeklyItems", ParentTask.ChangeWeeklyItems,
            "on" to after.on.takeIf { it != before.on },
            "askAt" to after.askAt.toFields().takeIf { after.askAt != before.askAt },
            "makeAt" to after.makeAt.toFields().takeIf { after.makeAt != before.makeAt },
            "parts" to after.parts.sorted().map { it.key }.takeIf { after.parts != before.parts },
            "maxPrice" to after.maxPrice.takeIf { it != before.maxPrice },
        )
    }

    override suspend fun setTheme(week: LocalDate, theme: String?) {
        run(ledger, "setWeeklyTheme", ParentTask.PickTheme, "week" to week.toString(), if (theme == null) "surprise" to true else "theme" to theme)
    }

    override suspend fun series(week: LocalDate): ItemSeries {
        val found = run(ledger, "getWeeklySeries", ParentTask.CheckNewItems, "week" to week.toString())
        return ItemSeries(
            week = week,
            theme = found.text("theme"),
            isSurprise = found["isSurprise"] == true,
            trying = found.count("trying"),
            leftOut = found.count("leftOut"),
            items = (found["items"] as? List<*>).orEmpty().mapNotNull { it.asFields()?.toWeeklyItem() },
        )
    }

    override suspend fun change(week: LocalDate, item: WeeklyItem, name: String, story: String, price: Int): WeeklyItem = itemIn(
        run(
            ledger, "changeWeeklyItem", ParentTask.CheckNewItems, "week" to week.toString(), "part" to item.part.key,
            "name" to name.takeIf { it != item.name }, "desc" to story.takeIf { it != item.story }, "price" to price.takeIf { it != item.price },
        ),
    )

    override suspend fun makeAgain(week: LocalDate, item: WeeklyItem): WeeklyItem =
        itemIn(run(pictures, "remakeWeeklyItem", ParentTask.CheckNewItems, "week" to week.toString(), "part" to item.part.key))

    override suspend fun answer(week: LocalDate, items: List<WeeklyItem>, approve: Boolean): Map<ShopPart, ItemAnswer> {
        val answers = run(ledger, "answerWeeklyItems", ParentTask.CheckNewItems, "week" to week.toString(), "parts" to items.map { it.part.key }, "approve" to approve)["answers"].asFields().orEmpty()
        return items.associate { it.part to (answerOf(answers.text(it.part.key)) ?: if (approve) ItemAnswer.Approved else ItemAnswer.Denied) }
    }

    private suspend fun run(on: Ledger, action: String, task: ParentTask, vararg args: Pair<String, Any?>): Fields {
        val code = account.ready().householdCode
        return session.withParent(WaitingTask(task)) { on.run(code, action, *args) }
    }

    private fun itemIn(answer: Fields): WeeklyItem = answer["item"].asFields()?.toWeeklyItem() ?: throw HeroException(Reason.Unknown)
}

private fun Fields.count(key: String): Int = (number(key) ?: 0).coerceIn(0, 99).toInt()

private fun WeekTime.toFields(): Fields = mapOf("day" to day.value % 7, "minute" to time.hour * 60 + time.minute)

/** The server counts days from Sunday, 0. */
private fun Any?.toWeekTime(): WeekTime? {
    val saved = asFields() ?: return null
    val day = saved.number("day")?.takeIf { it in 0..6 } ?: return null
    val minute = saved.number("minute")?.takeIf { it in 0 until 24 * 60 } ?: return null
    return WeekTime(DayOfWeek.of(if (day == 0L) 7 else day.toInt()), LocalTime.ofSecondOfDay(minute * 60))
}

internal fun Fields?.toWeeklyOverview(): WeeklyOverview {
    val saved = this.orEmpty()
    val usual = WeeklySettings()
    val parts = (saved["parts"] as? List<*>)?.let { names -> ShopPart.entries.filter { it.key in names }.toSet() }
    return WeeklyOverview(
        settings = WeeklySettings(
            on = saved["weeklyItemsOn"] == true,
            askAt = saved["askAt"].toWeekTime() ?: usual.askAt,
            makeAt = saved["makeAt"].toWeekTime() ?: usual.makeAt,
            parts = parts?.takeIf { it.isNotEmpty() } ?: usual.parts,
            maxPrice = saved.number("maxPrice")?.takeIf { it in WeeklySettings.PRICES }?.toInt() ?: usual.maxPrice,
        ),
        series = saved["weeks"].asFields().orEmpty().mapNotNull { (day, glance) -> glance.asFields()?.toGlance(day) }.sortedBy { it.week },
    )
}

private fun Fields.toGlance(day: String): SeriesGlance? {
    val week = try {
        LocalDate.parse(day)
    } catch (_: DateTimeException) {
        return null
    }
    val stage = when (text("stage")) {
        "ask" -> SeriesStage.Ask
        "set" -> SeriesStage.Set
        "making" -> SeriesStage.Making
        "ready" -> SeriesStage.Ready
        else -> return null
    }
    return SeriesGlance(week, stage, count("waiting"), count("trying"), count("leftOut"))
}

private fun answerOf(status: String?): ItemAnswer? = when (status) {
    "waiting" -> ItemAnswer.Waiting
    "approved" -> ItemAnswer.Approved
    "denied" -> ItemAnswer.Denied
    else -> null
}

private val helps = mapOf(
    "damage_boost" to ItemHelp.Battle, "hero_xp" to ItemHelp.HeroXp, "shield_duration" to ItemHelp.Shield, "joy_boost" to ItemHelp.Joy,
    "hunger_boost" to ItemHelp.Hunger, "energy_boost" to ItemHelp.Energy, "coin_boost" to ItemHelp.Coins, "xp_boost" to ItemHelp.Xp,
)

private fun Fields.toWeeklyItem(): WeeklyItem? {
    val bonus = this["bonus"].asFields()
    val help = helps[bonus?.text("type")]
    val amount = bonus?.count("amount") ?: 0
    return WeeklyItem(
        part = ShopPart.entries.find { it.key == text("part") } ?: return null,
        answer = answerOf(text("status")) ?: return null,
        name = text("name") ?: return null,
        story = text("desc").orEmpty(),
        price = number("price")?.toInt() ?: return null,
        bonus = if (help != null && amount > 0) ItemBonus(help, amount) else null,
        remakesLeft = count("remakesLeft"),
        picture = text("picture")?.takeIf { it.startsWith("data:image/") },
    )
}
