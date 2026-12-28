package com.littleheroes.core.contract

/** How hard learning games, Dino Workout and the brushing battle are for one kid. [key] is the web's value. */
enum class LearningLevel(val key: String) {
    Easy("easy"),
    Medium("medium"),
    Hard("hard"),
    ;

    companion object {
        private val byReadingLevel = mapOf("pre_reader" to Easy, "early" to Medium, "independent" to Hard)
        private val byAgeBand = mapOf("3-4" to Easy, "7-8" to Hard)

        /**
         * The level the web works out for a kid (`resolveHeroPersonalization` in
         * shared/heroPersonalization.js): the one a parent picked, or else the one that fits
         * their reading level or story age.
         */
        fun of(gameDifficulty: String?, readingLevel: String?, storyAgeBand: String?): LearningLevel {
            val picked = gameDifficulty?.trim()?.lowercase()
            return entries.find { it.key == picked }
                ?: byReadingLevel[readingLevel?.trim()?.lowercase()]
                ?: byAgeBand[storyAgeBand?.trim()]
                ?: Medium
        }
    }
}
