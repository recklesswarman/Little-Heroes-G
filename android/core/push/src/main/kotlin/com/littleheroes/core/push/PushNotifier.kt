package com.littleheroes.core.push

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object PushNotifier {
    fun show(context: Context, alert: PushAlert) {
        if (!hasPermission(context)) return
        // The phone may have updated while the alert was on its way.
        if (alert.kind == PushKind.AppUpdate && (alert.refId.toLongOrNull() ?: return) <= installedVersion(context)) return
        PushChannels.ensure(context)
        val channelId = if (alert.kind.isParent) PushChannels.PARENT_CHANNEL_ID else PushChannels.KID_CHANNEL_ID
        val (title, body) = formatMessage(context, alert)
        val launchIntent = (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            alert.writeToIntent(this)
        }
        val notificationId = notificationIdFor(alert)
        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val publicPlaceholder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_push_hero)
            .setContentTitle(context.getString(R.string.push_lock_screen_title))
            .build()

        val notification = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_push_hero)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicPlaceholder)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .setPriority(if (alert.kind.isParent) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
        } catch (_: SecurityException) {
            // Permission was revoked between checking and posting.
        }
    }

    internal fun installedVersion(context: Context): Long =
        context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode

    internal fun hasPermission(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    internal fun notificationIdFor(alert: PushAlert): Int =
        "${alert.kind.wire}:${alert.heroId.orEmpty()}".hashCode()

    internal fun formatMessage(context: Context, alert: PushAlert): Pair<String, String> {
        val text = alert.text.takeIf { it.isNotBlank() }
        return when (alert.kind) {
            PushKind.Request -> {
                val title = context.resources.getQuantityString(R.plurals.push_request_title, alert.count, alert.count)
                val body = if (alert.count > 1) {
                    context.getString(R.string.push_request_many_body)
                } else {
                    text ?: context.getString(R.string.push_request_one_body)
                }
                title to body
            }

            PushKind.Reply -> context.getString(R.string.push_reply_title) to
                (text ?: context.getString(R.string.push_reply_body))

            PushKind.Missed -> context.resources.getQuantityString(R.plurals.push_missed_title, alert.count, alert.count) to
                context.getString(R.string.push_missed_body)

            PushKind.KidMessage -> context.resources.getQuantityString(R.plurals.push_kid_message_title, alert.count, alert.count) to when {
                alert.count > 1 -> context.getString(R.string.push_kid_message_many_body)
                else -> text ?: context.getString(R.string.push_kid_message_voice_body)
            }

            // Says nothing about a kid or a word, whatever the server sent.
            PushKind.Spelling -> context.getString(R.string.push_spelling_title) to context.getString(R.string.push_spelling_body)

            PushKind.AppUpdate -> context.getString(R.string.push_update_title, alert.refId) to context.getString(R.string.push_update_body)

            // Nothing about the items: a kid may see the phone.
            PushKind.WeeklyTheme -> context.getString(R.string.push_theme_title) to context.getString(R.string.push_theme_body)

            PushKind.WeeklyItems -> context.getString(R.string.push_items_title) to context.getString(R.string.push_items_body)

            PushKind.Approved -> {
                val title = context.resources.getQuantityString(R.plurals.push_approved_title, alert.count, alert.count)
                val body = if (alert.count > 1) {
                    context.getString(R.string.push_approved_many_body)
                } else {
                    text ?: context.getString(R.string.push_approved_one_body)
                }
                title to body
            }

            PushKind.Redo -> context.getString(R.string.push_redo_title) to
                (text ?: context.getString(R.string.push_redo_body))

            PushKind.RewardApproved -> context.getString(R.string.push_reward_approved_title) to
                (text ?: context.getString(R.string.push_reward_approved_body))

            PushKind.RewardRejected -> context.getString(R.string.push_reward_rejected_title) to
                (text ?: context.getString(R.string.push_reward_rejected_body))

            PushKind.Shop -> {
                val title = context.resources.getQuantityString(R.plurals.push_shop_title, alert.count, alert.count)
                val body = if (alert.count > 1) {
                    context.getString(R.string.push_shop_body)
                } else {
                    text ?: context.getString(R.string.push_shop_body)
                }
                title to body
            }

            PushKind.Message -> context.getString(R.string.push_message_title) to
                (text ?: context.getString(R.string.push_message_body))
        }
    }
}
