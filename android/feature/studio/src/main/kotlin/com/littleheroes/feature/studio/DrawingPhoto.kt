package com.littleheroes.feature.studio

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.TakePicture
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.littleheroes.core.camera.loadPhoto
import com.littleheroes.core.design.Notice
import com.littleheroes.core.design.SideButton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

/** What asks for a photo of a drawing, from the camera or the gallery. [onPhoto] gets null when it can't be read. */
@Composable
internal fun rememberDrawingPhoto(onPhoto: (Bitmap?) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var isAsking by rememberSaveable { mutableStateOf(false) }
    var isCameraOff by remember { mutableStateOf(false) }
    fun open(uri: Uri, isOurs: Boolean) {
        isAsking = false
        scope.launch {
            val photo = try {
                loadPhoto(context, uri)
            } catch (_: IOException) {
                null
            }
            if (isOurs) withContext(Dispatchers.IO) { cameraFile(context).delete() }
            onPhoto(photo)
        }
    }

    val gallery = rememberLauncherForActivityResult(PickVisualMedia()) { uri -> if (uri != null) open(uri, isOurs = false) }
    val camera = rememberLauncherForActivityResult(TakePicture()) { isTaken -> if (isTaken) open(cameraUri(context), isOurs = true) }
    fun openCamera() = try {
        camera.launch(cameraUri(context))
    } catch (_: ActivityNotFoundException) {
        isCameraOff = true
    }
    val permission = rememberLauncherForActivityResult(RequestPermission()) { isAllowed -> if (isAllowed) openCamera() else isCameraOff = true }

    if (isAsking) {
        AlertDialog(
            onDismissRequest = { isAsking = false },
            title = { Text(stringResource(R.string.drawing_from)) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SideButton(stringResource(R.string.drawing_camera), {
                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) openCamera()
                        else permission.launch(Manifest.permission.CAMERA)
                    }, Modifier.fillMaxWidth())
                    SideButton(stringResource(R.string.drawing_gallery), { gallery.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly)) }, Modifier.fillMaxWidth())
                    if (isCameraOff) Notice(stringResource(R.string.drawing_no_camera), isError = true)
                }
            },
            confirmButton = { TextButton({ isAsking = false }) { Text(stringResource(R.string.studio_cancel)) } },
        )
    }
    return {
        isCameraOff = false
        isAsking = true
    }
}

private fun cameraFile(context: Context) = File(context.cacheDir, "drawings/drawing.jpg")

private fun cameraUri(context: Context): Uri {
    val file = cameraFile(context)
    file.parentFile?.mkdirs()
    return FileProvider.getUriForFile(context, "${context.packageName}.drawings", file)
}
