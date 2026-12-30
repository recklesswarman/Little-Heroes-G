package com.littleheroes.core.contract

import org.junit.Assert.assertEquals
import org.junit.Test

/** The same examples as scratch/verify_blocked_topic_forms.mjs. */
class BlockedTopicTest {
    private fun stops(topic: String, text: String) = KidWords.messageProblem(text, listOf(topic)) == KidWords.Problem.Topic

    @Test
    fun `a topic stops its forms and the words made from it`() {
        for ((topic, text) in listOf(
            "spiders" to "A spider sat down.", "spider" to "Two SPIDERS!", "spider" to "Spiderman", "spiders" to "a spiderweb",
            "box" to "three boxes", "puppy" to "happy puppies", "puppies" to "one puppy", "movies" to "a movie", "horses" to "a horse",
            "haunted house" to "the haunted houses", "fight" to "they were fighting", "fight" to "a fighter", "kill" to "killing",
            "kill" to "a killer", "kill" to "killed", "ghost" to "a ghostly light", "die" to "the flower died",
        )) assertEquals("$topic should stop: $text", true, stops(topic, text))
    }

    @Test
    fun `and leaves other words alone`() {
        for ((topic, text) in listOf(
            "ants" to "put on your pants", "ant" to "an elephant", "war" to "a warm coat", "car" to "she cares", "bees" to "to be kind",
            "toes" to "go to bed", "gas" to "a gate", "cat" to "a catalogue", "pig" to "pigment", "haunted house" to "a house", "a" to "a dog",
        )) assertEquals("$topic should not stop: $text", false, stops(topic, text))
    }
}
