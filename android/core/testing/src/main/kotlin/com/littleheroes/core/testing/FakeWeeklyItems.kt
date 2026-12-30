package com.littleheroes.core.testing

import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.ItemAnswer
import com.littleheroes.core.data.ItemBonus
import com.littleheroes.core.data.ItemHelp
import com.littleheroes.core.data.ItemSeries
import com.littleheroes.core.data.Reason
import com.littleheroes.core.data.SeriesGlance
import com.littleheroes.core.data.SeriesStage
import com.littleheroes.core.data.ShopPart
import com.littleheroes.core.data.WeeklyItem
import com.littleheroes.core.data.WeeklyItemsRepository
import com.littleheroes.core.data.WeeklyOverview
import com.littleheroes.core.data.WeeklySettings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.LocalDate

/** The weekly items of the sketch, boards 397 to 404. Off, as in a new family, until a test calls [ask] or [ready]. */
class FakeWeeklyItems internal constructor(private val record: (String) -> Unit) : WeeklyItemsRepository {
    val week: LocalDate = LocalDate.of(2026, 12, 26)

    override val overview = MutableStateFlow(WeeklyOverview())

    var now = ItemSeries(week, theme = null, isSurprise = false, trying = 0, leftOut = 0, items = emptyList())

    fun ask() {
        overview.value = WeeklyOverview(WeeklySettings(on = true), listOf(SeriesGlance(week, SeriesStage.Ask)))
    }

    fun ready(trying: Int = 0, leftOut: Int = 0) {
        now = ItemSeries(week, "Space", isSurprise = false, trying, leftOut, spaceItems.dropLast(trying + leftOut))
        overview.value = WeeklyOverview(WeeklySettings(on = true), listOf(SeriesGlance(week, SeriesStage.Ready, now.items.size, trying, leftOut)))
    }

    override suspend fun save(before: WeeklySettings, after: WeeklySettings) {
        record("saveWeeklyItems")
        overview.update { it.copy(settings = after) }
    }

    override suspend fun setTheme(week: LocalDate, theme: String?) {
        record("setTheme ${theme ?: "surprise"}")
        now = now.copy(theme = theme, isSurprise = theme == null)
        overview.update { all -> all.copy(series = all.series.map { it.copy(stage = SeriesStage.Set) }) }
    }

    override suspend fun series(week: LocalDate): ItemSeries {
        record("series $week")
        return now
    }

    override suspend fun change(week: LocalDate, item: WeeklyItem, name: String, story: String, price: Int): WeeklyItem {
        record("changeItem ${item.part} $name $price")
        return keep(item(item.part).copy(name = name, story = story, price = price)).copy(picture = null)
    }

    override suspend fun makeAgain(week: LocalDate, item: WeeklyItem): WeeklyItem {
        record("makeAgain ${item.part}")
        return keep(item(item.part).let { it.copy(remakesLeft = it.remakesLeft - 1) })
    }

    override suspend fun answer(week: LocalDate, items: List<WeeklyItem>, approve: Boolean): Map<ShopPart, ItemAnswer> {
        record("answerItems ${if (approve) "yes" else "no"} ${items.joinToString { it.part.name }}")
        items.forEach { keep(item(it.part).copy(answer = if (approve) ItemAnswer.Approved else ItemAnswer.Denied)) }
        overview.update { all -> all.copy(series = all.series.map { glance -> glance.copy(waiting = now.items.count { it.answer == ItemAnswer.Waiting }) }) }
        return items.associate { it.part to item(it.part).answer }
    }

    private fun item(part: ShopPart) = now.items.find { it.part == part } ?: throw HeroException(Reason.NoLongerThere)

    private fun keep(item: WeeklyItem): WeeklyItem {
        now = now.copy(items = now.items.map { if (it.part == item.part) item else it })
        return item
    }

    private companion object {
        fun item(part: ShopPart, name: String, story: String, price: Int, bonus: ItemBonus? = null) =
            WeeklyItem(part, ItemAnswer.Waiting, name, story, price, bonus, remakesLeft = 3, picture = "data:image/webp;base64,AAAA")

        val spaceItems = listOf(
            item(ShopPart.Weapon, "Moon Foam Blaster", "Shoots soft moon foam at sugar villains.", 140, ItemBonus(ItemHelp.Battle, 10)),
            item(ShopPart.HeroGear, "Rocket Jump Boots", "Hop over craters in one big jump.", 200, ItemBonus(ItemHelp.HeroXp, 8)),
            item(ShopPart.PetGear, "Space Walk Goggles", "Your pet can see every star.", 180, ItemBonus(ItemHelp.Coins, 5)),
            item(ShopPart.Accessory, "Star Map Compass", "Always points to the next star.", 160, ItemBonus(ItemHelp.Shield, 1)),
            item(ShopPart.Furniture, "Moonlight Lamp", "Glows softly at bedtime.", 120),
            item(ShopPart.PetToy, "Moon Rover", "Rolls all over the room.", 90, ItemBonus(ItemHelp.Joy, 20)),
            item(ShopPart.Snack, "Planet Berries", "Round and juicy.", 30, ItemBonus(ItemHelp.Hunger, 30)),
            item(ShopPart.Sticker, "Comet Sticker", "A comet with a long tail.", 45),
            item(ShopPart.Badge, "Moon Explorer Badge", "For heroes who explore.", 150),
            item(ShopPart.Trophy, "Saturn Trophy", "With a ring that shines.", 200),
            item(ShopPart.Loot, "Meteor Gem", "It fell from the sky.", 180),
        )
    }
}
