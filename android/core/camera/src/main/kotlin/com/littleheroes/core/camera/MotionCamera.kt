package com.littleheroes.core.camera

import android.content.Context
import android.os.SystemClock
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import java.nio.ByteBuffer

/**
 * A camera that only tells how things move. Nobody sees what it sees: it gives tiny pictures to the
 * app's own memory and never shows, saves or sends one. Ask for the CAMERA permission before [Watch].
 */
@Stable
interface MotionCamera {
    /**
     * The camera is on only while this is on the page and the app is open. [onPicture] gets one about
     * ten times a second, upright, with three bytes (red, green, blue) for each dot, row by row.
     * [onState] says [CameraState.Missing] when the tablet has no camera on that side that works.
     */
    @Composable
    fun Watch(isFront: Boolean, onState: (CameraState) -> Unit, onPicture: (ByteArray) -> Unit)
}

/** Its pictures are [width] by [height]. */
class TabletMotionCamera(private val context: Context, private val width: Int, private val height: Int) : MotionCamera {
    private var provider: ProcessCameraProvider? = null

    @Composable
    override fun Watch(isFront: Boolean, onState: (CameraState) -> Unit, onPicture: (ByteArray) -> Unit) {
        val owner = LocalLifecycleOwner.current
        val view = LocalView.current
        val tell by rememberUpdatedState(onPicture)
        val say by rememberUpdatedState(onState)
        val analysis = remember(isFront) {
            ImageAnalysis.Builder()
                .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
        }
        LaunchedEffect(owner, analysis) {
            say(CameraState.Starting)
            val state = try {
                val cameras = ProcessCameraProvider.awaitInstance(context.applicationContext).also { provider = it }
                val side = if (isFront) CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
                if (cameras.hasCamera(side)) {
                    view.display?.let { analysis.targetRotation = it.rotation }
                    cameras.unbind(analysis)
                    cameras.bindToLifecycle(owner, side, analysis)
                    CameraState.Ready
                } else {
                    CameraState.Missing
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // CameraX has many ways to say that this tablet has no camera that works.
                CameraState.Missing
            }
            say(state)
        }
        DisposableEffect(analysis) {
            var isGone = false
            var last = 0L
            val main = ContextCompat.getMainExecutor(context)
            analysis.setAnalyzer(Dispatchers.Default.limitedParallelism(1).asExecutor()) { image ->
                image.use {
                    val now = SystemClock.elapsedRealtime()
                    if (now - last < EVERY_MS) return@use
                    last = now
                    val small = it.shrunk(width, height)
                    main.execute { if (!isGone) tell(small) }
                }
            }
            onDispose {
                isGone = true
                analysis.clearAnalyzer()
                provider?.unbind(analysis)
            }
        }
    }

    private companion object {
        /** Nearly 100, because the camera's own steps don't fall on whole tenths. */
        const val EVERY_MS = 95L
    }
}

private fun ImageProxy.shrunk(toWidth: Int, toHeight: Int): ByteArray {
    val plane = planes[0]
    return shrink(plane.buffer, plane.rowStride, plane.pixelStride, width, height, imageInfo.rotationDegrees, toWidth, toHeight)
}

/** Points looked at along each side of a new dot. */
private const val POINTS = 4

/** [degrees] is how far the picture has to turn clockwise to stand upright. */
internal fun shrink(pixels: ByteBuffer, rowStride: Int, pixelStride: Int, width: Int, height: Int, degrees: Int, toWidth: Int, toHeight: Int): ByteArray {
    val out = ByteArray(toWidth * toHeight * 3)
    val sums = IntArray(3)
    for (row in 0 until toHeight) for (column in 0 until toWidth) {
        sums.fill(0)
        for (i in 0 until POINTS) for (j in 0 until POINTS) {
            val right = (column + (i + 0.5f) / POINTS) / toWidth
            val down = (row + (j + 0.5f) / POINTS) / toHeight
            val x = when (degrees) { 90 -> down; 180 -> 1 - right; 270 -> 1 - down; else -> right }
            val y = when (degrees) { 90 -> 1 - right; 180 -> 1 - down; 270 -> right; else -> down }
            val at = (y * height).toInt().coerceIn(0, height - 1) * rowStride + (x * width).toInt().coerceIn(0, width - 1) * pixelStride
            for (color in 0 until 3) sums[color] += pixels.get(at + color).toInt() and 0xFF
        }
        for (color in 0 until 3) out[(row * toWidth + column) * 3 + color] = (sums[color] / (POINTS * POINTS)).toByte()
    }
    return out
}
