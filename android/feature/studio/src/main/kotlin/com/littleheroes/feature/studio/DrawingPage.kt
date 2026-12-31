package com.littleheroes.feature.studio

import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.littleheroes.core.design.MainButton
import com.littleheroes.core.design.Panel
import com.littleheroes.core.design.SideButton
import kotlin.math.roundToInt

/** Crop the photo to the paper and confirm that it is a drawing, before anything is made of it. */
@Composable
internal fun DrawingPage(state: StudioState, model: StudioViewModel, onBack: () -> Unit) {
    val photo = state.photo ?: return
    val title = stringResource(R.string.drawing_title)
    if (state.isRefused) {
        val again = rememberDrawingPhoto(model::openPhoto)
        return Frame(title, onBack, Modifier) {
            Text(
                stringResource(R.string.drawing_refused), Modifier.fillMaxWidth().padding(top = 32.dp).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center,
            )
            Text(stringResource(R.string.drawing_refused_detail), Modifier.fillMaxWidth(), style = MaterialTheme.typography.bodyLarge, textAlign = TextAlign.Center)
            Said(state.note)
            SideButton(stringResource(R.string.drawing_again), again, Modifier.fillMaxWidth(), icon = R.drawable.studio_photo)
            SideButton(stringResource(R.string.drawing_words), model::describe, Modifier.fillMaxWidth())
        }
    }
    var kept by remember(photo) { mutableStateOf(Rect(0.06f, 0.06f, 0.94f, 0.94f)) }
    var isDrawing by remember(photo) { mutableStateOf(false) }
    val use = { inThreeD: Boolean -> model.useDrawing(photo.part(kept), inThreeD) }
    Frame(title, onBack, Modifier, foot = {
        SideButton(stringResource(R.string.drawing_as_is), { use(false) }, Modifier.weight(1f), enabled = isDrawing)
        MainButton(stringResource(R.string.drawing_make_solid), { use(true) }, Modifier.weight(1f), enabled = isDrawing)
    }, preview = { Cropper(photo, kept) { kept = it } }) {
        Said(state.note)
        Panel {
            Text(stringResource(R.string.drawing_inside), style = RowTitle)
            Quiet(stringResource(R.string.drawing_inside_detail))
        }
        Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainer) {
            Row(
                Modifier.fillMaxWidth().toggleable(isDrawing, role = Role.Checkbox) { isDrawing = it }.heightIn(min = 56.dp).padding(16.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
            ) {
                Checkbox(isDrawing, null)
                Text(stringResource(R.string.drawing_confirm), Modifier.weight(1f), style = RowTitle)
            }
        }
    }
}

private fun Bitmap.part(kept: Rect): Bitmap {
    val left = (kept.left * width).roundToInt().coerceIn(0, width - 1)
    val top = (kept.top * height).roundToInt().coerceIn(0, height - 1)
    return Bitmap.createBitmap(this, left, top, (kept.width * width).roundToInt().coerceIn(1, width - left), (kept.height * height).roundToInt().coerceIn(1, height - top))
}

/** The photo with four corners to drag. [kept] is a part of it, from 0 to 1. */
@Composable
private fun Cropper(photo: Bitmap, kept: Rect, onKeep: (Rect) -> Unit) = BoxWithConstraints(
    Modifier.fillMaxWidth().clip(MaterialTheme.shapes.large).background(MaterialTheme.colorScheme.surfaceContainer).padding(HANDLE / 2),
    contentAlignment = Alignment.Center,
) {
    val density = LocalDensity.current
    // As large as it fits, and never so high that the rest is far below.
    val shape = photo.width.toFloat() / photo.height
    val height = minOf(maxWidth / shape, if (maxWidth > 480.dp) 520.dp else 320.dp)
    val width = height * shape
    val size = with(density) { Size(width.toPx(), height.toPx()) }
    val now by rememberUpdatedState(kept)
    val line = MaterialTheme.colorScheme.primary
    val names = listOf(R.string.drawing_corner_1, R.string.drawing_corner_2, R.string.drawing_corner_3, R.string.drawing_corner_4)
    val moveIn = stringResource(R.string.drawing_corner_in)
    val moveOut = stringResource(R.string.drawing_corner_out)
    Box(Modifier.size(width, height)) {
        Image(photo.asImageBitmap(), stringResource(R.string.drawing_photo), Modifier.fillMaxSize(), contentScale = ContentScale.FillBounds)
        Canvas(Modifier.fillMaxSize()) {
            val part = Rect(kept.left * size.width, kept.top * size.height, kept.right * size.width, kept.bottom * size.height)
            val shade = Color.Black.copy(alpha = 0.55f)
            drawRect(shade, Offset.Zero, Size(size.width, part.top))
            drawRect(shade, Offset(0f, part.bottom), Size(size.width, size.height - part.bottom))
            drawRect(shade, Offset(0f, part.top), Size(part.left, part.height))
            drawRect(shade, Offset(part.right, part.top), Size(size.width - part.right, part.height))
            for (corner in 0..3) {
                val at = Offset(if (corner % 2 == 0) part.left else part.right, if (corner < 2) part.top else part.bottom)
                val along = Offset(if (corner % 2 == 0) 28.dp.toPx() else -28.dp.toPx(), if (corner < 2) 28.dp.toPx() else -28.dp.toPx())
                drawLine(line, at, at + Offset(along.x, 0f), 5.dp.toPx())
                drawLine(line, at, at + Offset(0f, along.y), 5.dp.toPx())
            }
        }
        for (corner in 0..3) {
            val name = stringResource(names[corner])
            val inward = Offset(if (corner % 2 == 0) STEP else -STEP, if (corner < 2) STEP else -STEP)
            Box(
                Modifier.offset {
                    val half = HANDLE.toPx() / 2
                    IntOffset(((if (corner % 2 == 0) kept.left else kept.right) * size.width - half).roundToInt(), ((if (corner < 2) kept.top else kept.bottom) * size.height - half).roundToInt())
                }.size(HANDLE).semantics {
                    contentDescription = name
                    customActions = listOf(
                        CustomAccessibilityAction(moveIn) { onKeep(now.moved(corner, inward)); true },
                        CustomAccessibilityAction(moveOut) { onKeep(now.moved(corner, -inward)); true },
                    )
                }.pointerInput(photo, size) {
                    detectDragGestures { change, by ->
                        change.consume()
                        onKeep(now.moved(corner, Offset(by.x / size.width, by.y / size.height)))
                    }
                },
            )
        }
        Text(
            stringResource(R.string.drawing_drag),
            Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp).background(Color(0xD9060E16), MaterialTheme.shapes.large).padding(horizontal = 14.dp, vertical = 6.dp),
            color = Color.White, style = MaterialTheme.typography.labelLarge,
        )
    }
}

/** Corners from the top left, row after row. They stay in the photo, and some of it is always left. */
internal fun Rect.moved(corner: Int, by: Offset): Rect {
    val x = if (corner % 2 == 0) (left + by.x).coerceIn(0f, right - LEAST) else (right + by.x).coerceIn(left + LEAST, 1f)
    val y = if (corner < 2) (top + by.y).coerceIn(0f, bottom - LEAST) else (bottom + by.y).coerceIn(top + LEAST, 1f)
    return Rect(if (corner % 2 == 0) x else left, if (corner < 2) y else top, if (corner % 2 == 0) right else x, if (corner < 2) bottom else y)
}

private val HANDLE = 48.dp
private const val STEP = 0.04f
private const val LEAST = 0.2f
