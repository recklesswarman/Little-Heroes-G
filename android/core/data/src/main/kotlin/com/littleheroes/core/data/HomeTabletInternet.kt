package com.littleheroes.core.data

import kotlinx.coroutines.flow.StateFlow
import java.io.IOException
import java.net.HttpURLConnection
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalTime

internal const val NETGUARD_PATH = "/api/netguard"

internal class HomeTabletInternet(
    private val server: HomeServer,
    private val account: StateFlow<Account>,
    private val idToken: suspend () -> String?,
    private val session: ParentSession,
) : TabletInternetRepository {
    override suspend fun look(withDevices: Boolean) = ask("status", "includeDevices" to withDevices)

    override suspend fun act(action: TabletAction, tabletId: String) = ask(action.key, "tabletId" to tabletId)

    override suspend fun save(tablets: List<ManagedTablet>, settings: InternetSettings) = ask(
        "save",
        "settings" to mapOf("youtube" to settings.youtube.key, "safeSearch" to settings.safeSearch, "alerts" to settings.alerts),
        "tablets" to tablets.map {
            mapOf(
                "id" to it.id, "name" to it.name, "heroId" to it.kidId, "client" to it.client,
                "offAt" to it.offAt?.toString()?.take(5).orEmpty(), "onAt" to it.onAt.toString().take(5), "bedtime" to it.bedtime,
            )
        },
    )

    override suspend fun removeAll() = ask("remove-all")

    private suspend fun ask(action: String, vararg more: Pair<String, Any?>): InternetAnswer {
        val home = account.ready()
        return session.withParent(WaitingTask(ParentTask.TabletInternet)) {
            val token = heroErrors { idToken() } ?: throw HeroException(Reason.NotAllowed)
            val body = toJson(mapOf("action" to action, "householdCode" to home.householdCode, *more)).toString()
            val answer = try {
                server.send(NETGUARD_PATH, mapOf("X-Parent-Id-Token" to token), body)
            } catch (_: IOException) {
                throw HeroException(Reason.Offline)
            }
            val data = parseJsonObject(answer.body.decodeToString())
            if (answer.status == HttpURLConnection.HTTP_UNAUTHORIZED || answer.status == HttpURLConnection.HTTP_FORBIDDEN) {
                val why = data?.text("error")
                // "Parent session ..." makes the session ask for the PIN again.
                if (why?.startsWith("Parent ") == true) throw HeroException(Reason.NotAllowed, why)
            }
            data.toAnswer(answer.status)
        }
    }
}

private fun Fields?.toAnswer(status: Int): InternetAnswer {
    if (this == null) return InternetAnswer.NoAnswer
    if (this["configured"] != true) {
        // With a reason it is a failure. Without one, there is simply no filter.
        return if (status == HttpURLConnection.HTTP_OK && text("error") == null) InternetAnswer.NotSetUp else InternetAnswer.NoAnswer
    }
    val tablets = this["tablets"] as? List<*> ?: return InternetAnswer.NoAnswer
    val settings = this["settings"].asFields().orEmpty()
    return InternetAnswer.Ready(
        TabletInternet(
            tablets = tablets.mapNotNull { it.asFields()?.toTablet() },
            settings = InternetSettings(
                youtube = YouTubeFilter.entries.find { it.key == settings.text("youtube") } ?: YouTubeFilter.Strict,
                safeSearch = settings["safeSearch"] != false,
                alerts = settings["alerts"] != false,
            ),
            devices = (this["devices"] as? List<*>)?.mapNotNull { it.asFields()?.toDevice() },
            working = status == HttpURLConnection.HTTP_OK && this["piholeOk"] != false,
            skipped = (this["skipped"] as? List<*>).orEmpty().filterIsInstance<String>(),
            filterAddress = text("dnsServerIp"),
        ),
    )
}

private fun Fields.toTablet(): ManagedTablet? {
    return ManagedTablet(
        id = text("id") ?: return null,
        name = text("name") ?: "Tablet",
        kidId = text("heroId").orEmpty(),
        client = text("client") ?: return null,
        offAt = clockTime(text("offAt")),
        onAt = clockTime(text("onAt")) ?: LocalTime.of(7, 0),
        bedtime = this["bedtime"] != false,
        online = this["online"] != false,
        reason = when (text("reason")) {
            "parent-on" -> InternetReason.ParentOn
            "parent-off" -> InternetReason.ParentOff
            "extra-time" -> InternetReason.ExtraTime
            "no-bedtime" -> InternetReason.NoBedtime
            "bedtime" -> InternetReason.Bedtime
            "bedtime-routine" -> InternetReason.BedtimeStory
            else -> InternetReason.Daytime
        },
        until = number("until")?.takeIf { it > 0 }?.let(Instant::ofEpochMilli),
        // Pi-hole counts in seconds.
        lastSeen = number("lastQuery")?.takeIf { it > 0 }?.let(Instant::ofEpochSecond),
    )
}

private fun Fields.toDevice(): SeenDevice? {
    val client = text("client") ?: return null
    return SeenDevice(
        client = client,
        name = text("name") ?: text("vendor") ?: "Unknown device",
        lastSeen = number("lastQuery")?.takeIf { it > 0 }?.let(Instant::ofEpochSecond),
    )
}

private fun clockTime(value: String?): LocalTime? = try {
    value?.let(LocalTime::parse)
} catch (_: DateTimeException) {
    null
}
