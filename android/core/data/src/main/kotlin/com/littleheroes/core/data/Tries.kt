package com.littleheroes.core.data

import java.util.UUID

/**
 * One ID per thing someone is trying to do. It is kept while the server may already have it, so
 * trying again doesn't pay or give twice. After a clear yes or no, the next try gets a new one.
 */
class Tries {
    private val ids = mutableMapOf<String, String>()

    suspend fun <T> run(name: String, action: suspend (tryId: String) -> T): T {
        val answer = try {
            action(ids.getOrPut(name) { UUID.randomUUID().toString() })
        } catch (e: HeroException) {
            if (e.reason != Reason.Offline && e.reason != Reason.Unknown) ids.remove(name)
            throw e
        }
        ids.remove(name)
        return answer
    }
}
