package com.littleheroes.core.push

import android.content.Intent

enum class PushKind(val wire: String, val isParent: Boolean) {
    Request("request", isParent = true),
    Reply("reply", isParent = true),
    Missed("missed", isParent = true),

    /** A kid told the parents something. No text means it was spoken. */
    KidMessage("kid_message", isParent = true),

    /** Monday: time to add spelling words. */
    Spelling("spelling", isParent = true),

    /** A new version of this app. The alert's refId is its number. */
    AppUpdate("app_update", isParent = true),

    /** Time to pick a theme for the week's new shop items, and later: the items are ready to check. */
    WeeklyTheme("weekly_theme", isParent = true),
    WeeklyItems("weekly_items", isParent = true),
    Approved("approved", isParent = false),
    Redo("redo", isParent = false),
    RewardApproved("reward_approved", isParent = false),
    RewardRejected("reward_rejected", isParent = false),
    Shop("shop", isParent = false),
    Message("message", isParent = false);

    companion object {
        fun fromWire(wire: String?): PushKind? = entries.find { it.wire == wire }
    }
}

data class PushAlert(
    val kind: PushKind,
    val count: Int,
    val text: String,
    val refId: String,
    val heroId: String?,
) {
    fun toDestination(): PushDestination = when (kind) {
        PushKind.Request, PushKind.Reply, PushKind.Missed, PushKind.WeeklyTheme, PushKind.WeeklyItems -> PushDestination.ParentInbox
        PushKind.KidMessage -> PushDestination.ParentMessages
        PushKind.Spelling -> PushDestination.ParentSpelling
        PushKind.AppUpdate -> PushDestination.ParentUpdates
        PushKind.Shop -> PushDestination.KidShop(heroId)
        PushKind.Approved, PushKind.Redo, PushKind.RewardApproved, PushKind.RewardRejected, PushKind.Message ->
            PushDestination.KidQuests(heroId)
    }

    fun writeToIntent(intent: Intent): Intent = intent.apply {
        putExtra(EXTRA_KIND, kind.wire)
        putExtra(EXTRA_REF_ID, refId)
        putExtra(EXTRA_HERO_ID, heroId.orEmpty())
    }

    companion object {
        const val EXTRA_KIND = "com.littleheroes.push.KIND"
        const val EXTRA_REF_ID = "com.littleheroes.push.REF_ID"
        const val EXTRA_HERO_ID = "com.littleheroes.push.HERO_ID"

        /** "yes" when a kid's widget was tapped on its Brush button. */
        internal const val EXTRA_BRUSH = "com.littleheroes.push.BRUSH"

        fun clearFromIntent(intent: Intent?) {
            intent?.removeExtra(EXTRA_BRUSH)
            intent?.removeExtra(EXTRA_KIND)
            intent?.removeExtra(EXTRA_REF_ID)
            intent?.removeExtra(EXTRA_HERO_ID)
        }

        fun fromData(data: Map<String, String>): PushAlert? {
            val kind = PushKind.fromWire(data["kind"]) ?: return null
            val count = data["count"]?.toIntOrNull()?.coerceAtLeast(1) ?: 1
            val text = data["text"].orEmpty().trim()
            val refId = data["refId"].orEmpty().trim()
            val heroId = data["heroId"]?.trim()?.ifEmpty { null }
            return PushAlert(kind = kind, count = count, text = text, refId = refId, heroId = heroId)
        }
    }
}

sealed interface PushDestination {
    val isParent: Boolean

    data object ParentInbox : PushDestination {
        override val isParent: Boolean = true
    }

    /** The messages page of the Inbox. */
    data object ParentMessages : PushDestination {
        override val isParent: Boolean = true
    }

    data object ParentSpelling : PushDestination {
        override val isParent: Boolean = true
    }

    data object ParentUpdates : PushDestination {
        override val isParent: Boolean = true
    }

    data class KidQuests(val heroId: String?) : PushDestination {
        override val isParent: Boolean = false
    }

    data class KidShop(val heroId: String?) : PushDestination {
        override val isParent: Boolean = false
    }

    /** Straight to the brushing battle, from the button on a kid's widget. */
    data class KidBrushing(val heroId: String?) : PushDestination {
        override val isParent: Boolean = false
    }

    companion object {
        /** For a widget: opens the same places as an alert does. */
        fun openQuests(intent: Intent, heroId: String): Intent = PushAlert(PushKind.Message, 1, "", "", heroId).writeToIntent(intent)
        fun openBrushing(intent: Intent, heroId: String): Intent = openQuests(intent, heroId).putExtra(PushAlert.EXTRA_BRUSH, "yes")
        fun openInbox(intent: Intent): Intent = PushAlert(PushKind.Request, 1, "", "", null).writeToIntent(intent)

        fun fromIntent(intent: Intent?): PushDestination? {
            if (intent == null) return null
            if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null
            val kind = PushKind.fromWire(intent.getStringExtra(PushAlert.EXTRA_KIND)) ?: return null
            val heroId = intent.getStringExtra(PushAlert.EXTRA_HERO_ID)?.trim()?.ifEmpty { null }
            return when (kind) {
                PushKind.Request, PushKind.Reply, PushKind.Missed, PushKind.WeeklyTheme, PushKind.WeeklyItems -> ParentInbox
                PushKind.KidMessage -> ParentMessages
                PushKind.Spelling -> ParentSpelling
                PushKind.AppUpdate -> ParentUpdates
                PushKind.Shop -> KidShop(heroId)
                PushKind.Approved, PushKind.Redo, PushKind.RewardApproved, PushKind.RewardRejected, PushKind.Message ->
                    if (intent.getStringExtra(PushAlert.EXTRA_BRUSH) == "yes") KidBrushing(heroId) else KidQuests(heroId)
            }
        }
    }
}
