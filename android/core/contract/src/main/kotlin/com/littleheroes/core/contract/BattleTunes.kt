package com.littleheroes.core.contract

import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The battle music of the shop, from src/data/battleTunes.js. The sound is `web/assets/music/<item>.webm`. */
object BattleTunes {
    /** Where a round starts in the file, in seconds. */
    val lead: Double by lazy { WebData.load("battle_tune_lead").jsonPrimitive.double }

    /** How long one round takes, in seconds, by the id of the item. */
    val rounds: Map<String, Double> by lazy { WebData.load("battle_tunes").jsonObject.mapValues { it.value.jsonPrimitive.double } }
}
