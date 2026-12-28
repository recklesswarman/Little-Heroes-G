package com.littleheroes.core.camera

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.camera.compose.CameraXViewfinder
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageCapture
import androidx.camera.core.ImageCaptureException
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.SurfaceRequest
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

enum class CameraState { Starting, Ready, Missing }

/** The camera for a photo. Ask for the CAMERA permission before showing [Viewfinder]. */
@Stable
interface PhotoCamera {
    val state: CameraState

    /** What the camera sees. The camera is on only while this is on the screen. */
    @Composable
    fun Viewfinder(modifier: Modifier)

    /** Upright. Fails with an [IOException] when the camera gives up. */
    suspend fun takePhoto(): Bitmap
}

/** The back camera, or the front one for a picture of the kid. A tablet with only one uses that. */
class TabletCamera(private val context: Context, private val isFront: Boolean = false) : PhotoCamera {
    override var state by mutableStateOf(CameraState.Starting)
        private set
    private var request by mutableStateOf<SurfaceRequest?>(null)
    private val preview = Preview.Builder().build().apply { setSurfaceProvider { request = it } }
    private val capture = ImageCapture.Builder().setCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY).build()
    private var provider: ProcessCameraProvider? = null

    @Composable
    override fun Viewfinder(modifier: Modifier) {
        val owner = LocalLifecycleOwner.current
        LaunchedEffect(owner) {
            state = CameraState.Starting
            state = try {
                val cameras = ProcessCameraProvider.awaitInstance(context.applicationContext).also { provider = it }
                val sides = listOf(CameraSelector.DEFAULT_BACK_CAMERA, CameraSelector.DEFAULT_FRONT_CAMERA)
                val side = (if (isFront) sides.reversed() else sides).firstOrNull(cameras::hasCamera)
                if (side == null) {
                    CameraState.Missing
                } else {
                    cameras.unbind(preview, capture)
                    cameras.bindToLifecycle(owner, side, preview, capture)
                    CameraState.Ready
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // CameraX has many ways to say that this tablet has no camera that works.
                CameraState.Missing
            }
        }
        DisposableEffect(owner) {
            onDispose {
                provider?.unbind(preview, capture)
                request = null
            }
        }
        request?.let { CameraXViewfinder(it, modifier) }
    }

    override suspend fun takePhoto(): Bitmap = suspendCancellableCoroutine { waiting ->
        capture.takePicture(
            Dispatchers.Default.asExecutor(),
            object : ImageCapture.OnImageCapturedCallback() {
                override fun onCaptureSuccess(image: ImageProxy) = try {
                    waiting.resume(image.use { it.toBitmap().turned(it.imageInfo.rotationDegrees) })
                } catch (e: RuntimeException) {
                    waiting.resumeWithException(IOException(e))
                }

                override fun onError(exception: ImageCaptureException) = waiting.resumeWithException(IOException(exception))
            },
        )
    }
}

private fun Bitmap.turned(degrees: Int): Bitmap =
    if (degrees == 0) this else Bitmap.createBitmap(this, 0, 0, width, height, Matrix().apply { postRotate(degrees.toFloat()) }, true)
