package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow
import java.time.DayOfWeek
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime

/** The parts of the shop that get a new item every week, as in functions-ledger/src/weeklyParts.ts. */
enum class ShopPart(internal val key: String) {
    Weapon("weapon"), HeroGear("hero_gear"), PetGear("pet_gear"), Accessory("accessory"), Furniture("furniture"), PetToy("pet_toy"),
    Snack("snack"), Sticker("sticker"), Badge("badge"), Trophy("trophy"), Loot("loot"),
}

/** A time that comes back every week, on the family's clock. */
data class WeekTime(val day: DayOfWeek, val time: LocalTime)

data class WeeklySettings(
    val on: Boolean = false,
    val askAt: WeekTime = WeekTime(DayOfWeek.SATURDAY, LocalTime.of(21, 30)),
    val makeAt: WeekTime = WeekTime(DayOfWeek.SUNDAY, LocalTime.of(21, 30)),
    val parts: Set<ShopPart> = ShopPart.entries.toSet(),
    val maxPrice: Int = 300,
) {
    /** The server refuses less than an hour to answer, and more than four days. */
    val timesFit: Boolean
        get() {
            val days = Math.floorMod(makeAt.day.value - askAt.day.value, 7).toLong()
            val gap = Duration.ofDays(days) + Duration.between(askAt.time, makeAt.time)
            return (if (gap > Duration.ZERO) gap else gap.plusDays(7)) in Duration.ofHours(1)..Duration.ofDays(4)
        }

    companion object {
        val PRICES = 25..1000
        const val PRICE_STEP = 25
    }
}

/** How far a week's items are: the question, a theme that is set, the making, and the checking. */
enum class SeriesStage { Ask, Set, Making, Ready }

/** What every family device may know about a week's new items: no names, pictures or theme. */
data class SeriesGlance(
    /** The day the parent was asked. */
    val week: LocalDate,
    val stage: SeriesStage,
    /** Items a parent has yet to approve or deny. */
    val waiting: Int = 0,
    /** Items that are still being made. */
    val trying: Int = 0,
    /** Items that couldn't be made. */
    val leftOut: Int = 0,
)

data class WeeklyOverview(
    val settings: WeeklySettings = WeeklySettings(),
    /** Oldest first. Usually none or one. */
    val series: List<SeriesGlance> = emptyList(),
) {
    /** The ones that need the parent: a question that is still open, or items to check. */
    val forInbox: List<SeriesGlance>
        get() = series.filter { if (it.stage == SeriesStage.Ask) settings.on else it.stage == SeriesStage.Ready && it.waiting > 0 }
}

enum class ItemAnswer { Waiting, Approved, Denied }

enum class ItemHelp { Battle, HeroXp, Shield, Joy, Hunger, Energy, Coins, Xp }

/** What an item does, such as 10 percent for [ItemHelp.Battle] or 2 seconds for [ItemHelp.Shield]. */
data class ItemBonus(val help: ItemHelp, val amount: Int)

data class WeeklyItem(
    val part: ShopPart,
    val answer: ItemAnswer,
    val name: String,
    val story: String,
    val price: Int,
    val bonus: ItemBonus? = null,
    /** How often a parent may still ask for another picture. */
    val remakesLeft: Int = 0,
    /** A data address, only while it waits. */
    val picture: String? = null,
)

data class ItemSeries(
    val week: LocalDate,
    /** Null until someone picked one. */
    val theme: String?,
    val isSurprise: Boolean,
    val trying: Int,
    val leftOut: Int,
    val items: List<WeeklyItem>,
)

/** New shop items every week. All but [overview] needs the parent's PIN, as in [ParentUnlock]. */
interface WeeklyItemsRepository {
    val overview: Flow<WeeklyOverview>

    /** Saves what is different from [before]. */
    suspend fun save(before: WeeklySettings, after: WeeklySettings)

    /** Null is "Surprise me". */
    suspend fun setTheme(week: LocalDate, theme: String?)
    suspend fun series(week: LocalDate): ItemSeries

    /** The item as the server has it now, without its picture. */
    suspend fun change(week: LocalDate, item: WeeklyItem, name: String, story: String, price: Int): WeeklyItem

    /** The same item with another picture. Takes up to a minute. */
    suspend fun makeAgain(week: LocalDate, item: WeeklyItem): WeeklyItem

    /** Approved ones go in the shop at once. An item that was answered before keeps that answer. */
    suspend fun answer(week: LocalDate, items: List<WeeklyItem>, approve: Boolean): Map<ShopPart, ItemAnswer>

    companion object {
        const val MAX_THEME = 40
        const val MAX_NAME = 40
        const val MAX_STORY = 160
        const val MAX_PRICE = 9_999
    }
}
