package com.littleheroes.core.data

internal class HouseholdPush(private val ledger: Ledger) : PushRepository {
    override suspend fun registerPush(code: String, role: String, heroId: String?, installationId: String, appVersion: Long?) {
        ledger.run(code, "registerPush", "role" to role, "heroId" to heroId, "installationId" to installationId, "appVersion" to appVersion)
    }

    override suspend fun unregisterPush(code: String, installationId: String) {
        ledger.run(code, "unregisterPush", "installationId" to installationId)
    }
}
