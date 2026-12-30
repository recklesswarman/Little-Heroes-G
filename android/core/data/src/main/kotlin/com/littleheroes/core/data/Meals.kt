package com.littleheroes.core.data

import com.littleheroes.core.contract.Meal
import com.littleheroes.core.contract.MealPlan
import com.littleheroes.core.contract.MealSettings
import com.littleheroes.core.contract.SchoolMenu
import kotlinx.coroutines.flow.Flow
import java.time.LocalDate

/** The family's meals. The web, the fridge display and recipe apps show and change the same ones. */
interface MealsRepository {
    val plan: Flow<MealPlan>

    /** Safe to try again with the same meal: its ID keeps it from being added twice. */
    suspend fun addMeal(meal: Meal)
    suspend fun removeMeal(id: String)
    suspend fun changeSettings(change: MealSettings.() -> MealSettings)

    /**
     * The school's menu for the seven days from [from], or null when it can't be had. Asks only a public
     * site, and sends nothing but the school and the days. With [isFresh] a saved copy won't do. Never fails.
     */
    suspend fun schoolMenu(slug: String, from: LocalDate, isFresh: Boolean = false): SchoolMenu?
}
