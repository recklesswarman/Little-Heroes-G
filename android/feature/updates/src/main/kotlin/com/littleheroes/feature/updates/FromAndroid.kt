package com.littleheroes.feature.updates

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.text.format.DateUtils
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import java.time.Instant

/** "December 30". */
@Composable
internal fun day(at: Instant): String =
    DateUtils.formatDateTime(LocalContext.current, at.toEpochMilli(), DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_NO_YEAR)

/** Android's own switch for this app. False when this device has no such page. */
internal fun Context.openInstallSettings(): Boolean = try {
    startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", packageName, null)))
    true
} catch (_: ActivityNotFoundException) {
    false
}
