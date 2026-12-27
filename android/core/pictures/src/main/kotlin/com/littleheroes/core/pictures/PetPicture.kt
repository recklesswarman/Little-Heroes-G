package com.littleheroes.core.pictures

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer

/** A pet without the corners of its picture, so it stands in the scene behind it. */
@Composable
fun PetPicture(picture: String, modifier: Modifier = Modifier) {
    Box(modifier, Alignment.Center) {
        WebPicture(
            picture, null,
            Modifier.aspectRatio(1f, matchHeightConstraintsFirst = true)
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    drawRect(
                        Brush.radialGradient(0.66f to Color.Black, 0.98f to Color.Transparent, center = center, radius = size.minDimension / 2),
                        blendMode = BlendMode.DstIn,
                    )
                },
        )
    }
}
