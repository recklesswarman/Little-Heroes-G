package com.littleheroes.core.contract

/**
 * Kotlin port of evaluateCustomPetHabitSynergy in src/state/petProfileResolver.js: a pet that a parent made
 * helps with one habit. PetHabitsTest compares it with the web's own code.
 */
object PetHabits {
    private val groups: Map<String, Set<String>> = listOf(
        listOf("brush_teeth", "dental") to setOf(
            "brush_teeth", "dental", "brush_teeth_am", "brush_teeth_pm", "morning_brush", "bedtime_brush", "teeth", "teeth_am", "teeth_pm", "wp_morning_teeth", "wp_night_teeth", "sugar_fortress_night_showdown", "toothbrush_adventure_battle",
        ),
        listOf("bedtime", "bedtime_routine") to setOf(
            "bedtime", "bedtime_routine", "sleep_on_time", "night_bedtime", "wp_bedtime", "bedtime_story", "sleep", "pajamas_tidy",
        ),
        listOf("chores") to setOf(
            "chores", "clean_room", "clean_toys", "make_bed", "wp_tidy_room", "wp_wake_up", "bed", "toys", "pajamas_tidy",
        ),
        listOf("clean_room", "clean_toys") to setOf(
            "chores", "clean_room", "clean_toys", "wp_tidy_room", "toys",
        ),
        listOf("nutrition", "healthy_eating") to setOf(
            "nutrition", "healthy_eating", "healthy_snack", "eat_healthy_snack", "snack", "drink_water", "wp_hydration", "water", "eat_veggies",
        ),
        listOf("drink_water") to setOf(
            "drink_water", "wp_hydration", "water", "nutrition",
        ),
        listOf("reading", "homework") to setOf(
            "reading", "reading_time", "homework", "homework_reading", "wp_homework", "learning_challenge",
        ),
    ).flatMap { (habits, ids) -> habits.map { it to ids } }.toMap()

    /** What the web calls each habit, in small letters. */
    private val labels = mapOf(
        "brush_teeth" to "brush teeth",
        "dental" to "brush teeth",
        "bedtime" to "bedtime",
        "bedtime_routine" to "bedtime",
        "chores" to "chores",
        "clean_room" to "clean room",
        "clean_toys" to "clean toys",
        "nutrition" to "healthy eating",
        "healthy_eating" to "healthy eating",
        "drink_water" to "drink water",
        "reading" to "reading",
        "homework" to "reading & homework",
    )
    private val spaces = Regex("\\s+")
    private val percent = Regex("(\\d+)\\s*%")

    /** By how many percent this pet raises the coins of a chore: 0 when it helps with something else. */
    fun bonusPercent(assignedHabit: String?, habitBonus: String?, taskId: String, title: String): Int {
        val habit = assignedHabit?.lowercase()?.trim()?.replace(spaces, "_")?.ifEmpty { null } ?: return 0
        val ids = (LedgerIds.getTaskAliasGroup(taskId) + taskId).map { it.lowercase().trim() }
        val label = labels[habit] ?: habit.replace('_', ' ')
        val helps = ids.any { it in (groups[habit] ?: setOf(habit)) } || label in title.lowercase()
        if (!helps) return 0
        return percent.find(habitBonus.orEmpty())?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(5, 100) ?: 25
    }
}
