package com.littleheroes.widget.window

import android.content.Context
import android.content.Intent
import android.net.Uri

/** What a tap on the parent's widget wants to do. The window asks first, and nothing happens without an answer there. */
sealed interface WidgetAsk {
    data class Approve(val requestId: String) : WidgetAsk
    data class Reject(val requestId: String) : WidgetAsk
    data object ApproveAll : WidgetAsk
    data object Message : WidgetAsk
}

private const val SCHEME = "littleheroes-widget"

/** Android takes two intents for the same one unless their address differs, so each question has its own. */
fun windowIntent(context: Context, ask: WidgetAsk): Intent {
    val (what, id) = when (ask) {
        is WidgetAsk.Approve -> "approve" to ask.requestId
        is WidgetAsk.Reject -> "reject" to ask.requestId
        WidgetAsk.ApproveAll -> "approve-all" to null
        WidgetAsk.Message -> "message" to null
    }
    val address = Uri.Builder().scheme(SCHEME).authority(what).apply { if (id != null) appendPath(id) }.build()
    return Intent(context, WidgetWindowActivity::class.java)
        .setData(address)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
}

fun askFrom(intent: Intent): WidgetAsk? {
    val address = intent.data?.takeIf { it.scheme == SCHEME } ?: return null
    val id = address.lastPathSegment
    return when (address.authority) {
        "approve" -> id?.let(WidgetAsk::Approve)
        "reject" -> id?.let(WidgetAsk::Reject)
        "approve-all" -> WidgetAsk.ApproveAll
        "message" -> WidgetAsk.Message
        else -> null
    }
}
