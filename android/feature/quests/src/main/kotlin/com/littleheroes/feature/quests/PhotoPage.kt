package com.littleheroes.feature.quests

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.littleheroes.core.camera.CameraState
import com.littleheroes.core.camera.PhotoCamera
import com.littleheroes.core.camera.loadPhoto
import com.littleheroes.core.data.Quest
import com.littleheroes.core.design.KidIcons
import com.littleheroes.core.design.KidType
import com.littleheroes.core.design.ReadAloudButton
import com.littleheroes.core.design.isPhoneWindow
import com.littleheroes.core.kid.KidPage
import com.littleheroes.core.kid.KidScope
import com.littleheroes.core.pictures.KidButton
import com.littleheroes.core.pictures.KidQuietButton
import com.littleheroes.core.pictures.KidTone

/** Show a parent what you did: take a photo or pick one, look at it, and send it. */
@Composable
internal fun PhotoPage(scope: KidScope, quest: Quest, model: QuestsViewModel, camera: PhotoCamera) {
    val context = LocalContext.current
    fun isAllowed() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var allowed by remember { mutableStateOf(isAllowed()) }
    var refused by rememberSaveable { mutableStateOf(false) }
    // A parent may have turned it on in the settings meanwhile.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { allowed = isAllowed() }
    val ask = rememberLauncherForActivityResult(RequestPermission()) {
        allowed = it
        refused = !it
    }
    val pick = rememberLauncherForActivityResult(PickVisualMedia()) { uri -> if (uri != null) model.photoFrom { loadPhoto(context, uri) } }

    val photo = model.photo
    val missing = allowed && camera.state == CameraState.Missing
    BackHandler(enabled = !model.isSending) { model.closePhoto() }

    KidPage(scope, quest.title, onBack = { if (!model.isSending) model.closePhoto() }) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val isPhone = isPhoneWindow()
            val isWide = (isPhone || maxWidth >= 700.dp) && maxWidth > maxHeight
            val picture: @Composable (Modifier) -> Unit = { modifier ->
                Box(
                    modifier.clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainerLowest),
                    contentAlignment = Alignment.Center,
                ) {
                    when {
                        photo != null -> Image(photo.asImageBitmap(), stringResource(R.string.photo_yours), Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
                        !allowed -> Hint(KidIcons.Camera, stringResource(if (refused) R.string.photo_camera_off else R.string.photo_ask))
                        missing -> Hint(KidIcons.Camera, stringResource(R.string.photo_no_camera))
                        else -> {
                            val words = stringResource(R.string.photo_viewfinder)
                            camera.Viewfinder(Modifier.fillMaxSize().semantics { contentDescription = words })
                            if (camera.state == CameraState.Starting) CircularProgressIndicator()
                        }
                    }
                }
            }
            val controls: @Composable ColumnScope.() -> Unit = {
                val problem = model.photoProblem?.let { stringResource(it.words) }
                val words = problem ?: stringResource(if (photo == null) R.string.photo_why else R.string.photo_ready)
                Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                    Text(words, Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, style = KidType.body)
                    ReadAloudButton(words)
                }
                when {
                    photo != null -> {
                        KidButton(
                            stringResource(if (model.isSending) R.string.photo_sending else R.string.photo_send), { model.sendPhoto(quest) },
                            busy = model.isSending, tone = KidTone.Gold, icon = KidIcons.Message,
                        )
                        if (model.photoProblem == PhotoProblem.NotSent) {
                            KidQuietButton(stringResource(R.string.photo_skip), { model.finishWithoutPhoto(quest) }, enabled = !model.isSending)
                        }
                        KidQuietButton(stringResource(R.string.photo_again), model::dropPhoto, enabled = !model.isSending)
                    }
                    else -> {
                        if (!allowed && !refused) KidButton(stringResource(R.string.photo_turn_on), { ask.launch(Manifest.permission.CAMERA) }, icon = KidIcons.Camera)
                        if (allowed && !missing) {
                            KidButton(
                                stringResource(R.string.photo_take), { model.photoFrom(camera::takePhoto) },
                                enabled = camera.state == CameraState.Ready, busy = model.isTaking, icon = KidIcons.Camera,
                            )
                        }
                        KidQuietButton(
                            stringResource(R.string.photo_pick), { pick.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) },
                            enabled = !model.isTaking,
                        )
                    }
                }
            }
            if (isWide) {
                Row(Modifier.fillMaxSize(), Arrangement.spacedBy(20.dp)) {
                    picture(Modifier.weight(1f).fillMaxHeight())
                    Column(Modifier.width(if (isPhone) 270.dp else 300.dp).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), content = controls)
                }
            } else {
                Column(Modifier.fillMaxSize(), Arrangement.spacedBy(16.dp)) {
                    picture(Modifier.weight(1f).fillMaxWidth())
                    Column(Modifier.heightIn(max = this@BoxWithConstraints.maxHeight * 0.6f).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), content = controls)
                }
            }
        }
    }
}

@Composable
private fun Hint(icon: ImageVector, words: String) {
    Column(Modifier.padding(24.dp).verticalScroll(rememberScrollState()), Arrangement.spacedBy(14.dp), Alignment.CenterHorizontally) {
        Icon(icon, null, Modifier.size(72.dp), tint = MaterialTheme.colorScheme.secondary)
        Text(words, style = KidType.section, textAlign = TextAlign.Center)
    }
}
