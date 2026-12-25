package com.littleheroes.feature.inbox

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import com.littleheroes.core.design.SideButton

/** The kid's photo, cropped to fit the page. A tap shows all of it. */
@Composable
internal fun Photo(url: String, label: String, modifier: Modifier = Modifier) {
    var fullScreen by rememberSaveable { mutableStateOf(false) }
    Surface(modifier, shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
        LoadedPhoto(url, label, ContentScale.Crop, onOpen = { fullScreen = true })
    }
    if (fullScreen) {
        Dialog(
            onDismissRequest = { fullScreen = false },
            properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surfaceContainerLowest) {
                Box(Modifier.safeDrawingPadding()) {
                    LoadedPhoto(url, label, ContentScale.Fit)
                    SideButton(stringResource(R.string.request_close), { fullScreen = false }, Modifier.align(Alignment.TopEnd).padding(16.dp))
                }
            }
        }
    }
}

@Composable
private fun LoadedPhoto(url: String, label: String, scale: ContentScale, onOpen: (() -> Unit)? = null) {
    val secure = url.startsWith("https://", ignoreCase = true)
    var attempt by remember(url) { mutableIntStateOf(0) }
    var failed by remember(url) { mutableStateOf(!secure) }
    var loaded by remember(url) { mutableStateOf(false) }

    if (failed) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(stringResource(R.string.request_photo_failed), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
            if (secure) {
                SideButton(stringResource(R.string.request_try_again), {
                    attempt++
                    failed = false
                })
            }
        }
        return
    }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        val open = if (loaded && onOpen != null) {
            Modifier.clickable(onClickLabel = stringResource(R.string.request_photo_open), role = Role.Button, onClick = onOpen)
        } else {
            Modifier
        }
        key(attempt) {
            AsyncImage(
                // Never saved on the phone, so it can't outlive signing out.
                model = ImageRequest.Builder(LocalContext.current).data(url).diskCachePolicy(CachePolicy.DISABLED).build(),
                contentDescription = label,
                modifier = Modifier.fillMaxSize().then(open),
                onState = {
                    loaded = it is AsyncImagePainter.State.Success
                    failed = it is AsyncImagePainter.State.Error
                },
                contentScale = scale,
            )
        }
        if (!loaded) Loading(stringResource(R.string.request_photo_loading))
        if (loaded && onOpen != null) {
            Surface(
                Modifier.align(Alignment.BottomEnd).padding(12.dp).clearAndSetSemantics {},
                shape = MaterialTheme.shapes.small,
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.85f),
            ) {
                Text(
                    stringResource(R.string.request_photo_whole),
                    Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                    style = MaterialTheme.typography.labelLarge,
                )
            }
        }
    }
}
