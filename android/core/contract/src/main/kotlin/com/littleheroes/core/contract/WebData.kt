package com.littleheroes.core.contract

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

/** Game and settings data exported from the web app at build time (scripts/android/export-contract.mjs). */
object WebData {
    /** @param name a dataset from the export script, such as `bosses` or `phet_sims`. */
    fun load(name: String): JsonElement {
        val stream = requireNotNull(WebData::class.java.getResourceAsStream("/contract/$name.json")) {
            "No web dataset named $name"
        }
        return stream.use { Json.parseToJsonElement(it.readBytes().decodeToString()) }
    }
}
