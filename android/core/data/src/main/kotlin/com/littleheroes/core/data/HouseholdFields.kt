package com.littleheroes.core.data

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

/** Where the web keeps most of what it saves for the whole family (buildCloudStateSnapshot in src/services/firestoreSyncService.js). */
internal const val SNAPSHOT = "stateSnapshot"

/**
 * These fields of the household document, from its top or from [SNAPSHOT]. The top wins unless its list
 * is empty, as in householdStateFromData in server/householdReader.js.
 */
internal fun Documents.watchHousehold(path: String, vararg names: String): Flow<Seen<Fields?>> =
    watch(path, *names, *names.map { "$SNAPSHOT.$it" }.toTypedArray()).map { seen ->
        val fields = seen.value ?: return@map seen
        Seen(
            names.associateWith { name ->
                val top = fields[name]
                val below = fields["$SNAPSHOT.$name"]
                if (top == null || (top is List<*> && top.isEmpty() && below is List<*>)) below else top
            },
            seen.fromCache,
        )
    }

/** The pets a parent made. The web moved them from the list with all pets to their own. */
internal val HOMEMADE_PETS = arrayOf("customPets", "pets")

internal fun homemadePetsIn(household: Fields): List<Fields> =
    HOMEMADE_PETS.flatMap { (household[it] as? List<*>).orEmpty() }.mapNotNull { it.asFields() }.filter { it["isCustom"] == true }.distinctBy { it.text("id") }
