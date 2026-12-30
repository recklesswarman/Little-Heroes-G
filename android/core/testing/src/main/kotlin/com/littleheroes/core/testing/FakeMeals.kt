package com.littleheroes.core.testing

import com.littleheroes.core.contract.FoodGroup
import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealPlan
import com.littleheroes.core.contract.MealSettings
import com.littleheroes.core.contract.MealType
import com.littleheroes.core.contract.SchoolDay
import com.littleheroes.core.contract.SchoolMeal
import com.littleheroes.core.contract.SchoolMenu
import com.littleheroes.core.data.MealsRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** Two family dinners, a packed lunch, and a school that cooks on Monday to Wednesday. */
class FakeMeals internal constructor(now: Instant, private val record: (String) -> Unit) : MealsRepository {
    private val today: LocalDate = now.atZone(ZoneOffset.UTC).toLocalDate()

    /** The Monday of the week that [FakeHeroServices.now] is in. */
    val monday: LocalDate = today.minusDays(today.dayOfWeek.value - 1L)

    override val plan = MutableStateFlow(
        MealPlan(
            MealSettings(showSchoolMenu = true, showAllSchoolItems = false, schoolSlug = "MapleStreet", schoolName = "Maple Street School", tomorrowLunchAlert = true),
            listOf(
                Meal("m1", monday, MealType.Dinner, "Tacos", "Extra guacamole"),
                Meal("m2", monday.plusDays(1), MealType.Dinner, "Chicken and rice", source = "Recipe vault", recipeUrl = "https://recipes.example/chicken"),
                Meal("m3", monday.plusDays(2), MealType.Lunch, "Packed lunch", replacesSchool = true),
            ),
        ),
    )

    /** False when the school's site doesn't answer. */
    var hasMenu = true


    override suspend fun addMeal(meal: Meal) {
        record("addMeal ${meal.date} ${meal.type.key} ${meal.title}")
        plan.update { it.copy(meals = it.meals.filter { old -> old.id != meal.id } + meal) }
    }

    override suspend fun removeMeal(id: String) {
        record("removeMeal $id")
        plan.update { it.copy(meals = it.meals.filter { meal -> meal.id != id }) }
    }

    override suspend fun changeSettings(change: MealSettings.() -> MealSettings) {
        record("changeSettings")
        plan.update { it.copy(settings = it.settings.change()) }
    }

    override suspend fun schoolMenu(slug: String, from: LocalDate, isFresh: Boolean): SchoolMenu? {
        if (!hasMenu) return null
        fun lunch(vararg main: String) = SchoolMeal(main.toList(), listOf(FoodGroup.Veggie to "Carrots", FoodGroup.Fruit to "Apple slices", FoodGroup.Milk to "Milk"))
        return SchoolMenu(
            "Maple Street School",
            listOf(
                SchoolDay(from, SchoolMeal(listOf("Oat bar"), emptyList()), lunch("Turkey sandwich", "Pizza")),
                SchoolDay(from.plusDays(1), null, lunch("Pasta with tomato")),
                SchoolDay(from.plusDays(2), null, lunch("Cheeseburger")),
                SchoolDay(from.plusDays(4), null, null),
            ),
        )
    }
}
