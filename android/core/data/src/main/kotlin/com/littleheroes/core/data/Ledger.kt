package com.littleheroes.core.data

/** Calls the server's one `ledger` function. */
internal class Ledger(private val transport: LedgerTransport, private val deviceId: () -> String) {
    suspend fun run(code: String, action: String, vararg args: Pair<String, Any?>): Fields {
        val given = args.toMap().filterValues { it != null }
        // For revokeDevice, "deviceId" is the device to sign out, not this one.
        val ownKey = if (action == "revokeDevice") "actorDeviceId" else "deviceId"
        return heroErrors {
            transport.call(mapOf("action" to action, "code" to code, "args" to plain(given + (ownKey to deviceId()))))
        }.asFields().orEmpty()
    }

    /** The SDK wraps every Long in a typed object. The server expects ordinary numbers. */
    private fun plain(value: Any?): Any? = when (value) {
        is Map<*, *> -> value.mapValues { plain(it.value) }
        is Iterable<*> -> value.map(::plain)
        is Long -> if (value in Int.MIN_VALUE..Int.MAX_VALUE) value.toInt() else value
        else -> value
    }
}
