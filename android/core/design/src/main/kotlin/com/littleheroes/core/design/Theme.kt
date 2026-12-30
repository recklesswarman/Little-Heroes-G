package com.littleheroes.core.design

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

private fun variableFont(resId: Int) = FontFamily(
    listOf(FontWeight.Normal, FontWeight.Medium, FontWeight.SemiBold, FontWeight.Bold, FontWeight.ExtraBold).map { weight ->
        Font(resId, weight, variationSettings = FontVariation.Settings(FontVariation.weight(weight.weight)))
    },
)

private val Headline = variableFont(R.font.plus_jakarta_sans)
private val Body = variableFont(R.font.quicksand)

/** Same colors as the web, which has one dark look, so the phone's light mode is not followed. */
private val HeroColors = darkColorScheme(
    primary = WebColors.primary,
    onPrimary = WebColors.onPrimary,
    primaryContainer = WebColors.primaryContainer,
    onPrimaryContainer = WebColors.onPrimaryContainer,
    inversePrimary = WebColors.inversePrimary,
    secondary = WebColors.secondary,
    onSecondary = WebColors.onSecondary,
    secondaryContainer = WebColors.secondaryContainer,
    onSecondaryContainer = WebColors.onSecondaryContainer,
    tertiary = WebColors.tertiary,
    onTertiary = WebColors.onTertiary,
    tertiaryContainer = WebColors.tertiaryContainer,
    onTertiaryContainer = WebColors.onTertiaryContainer,
    background = WebColors.background,
    onBackground = WebColors.onBackground,
    surface = WebColors.surface,
    onSurface = WebColors.onSurface,
    surfaceVariant = WebColors.surfaceVariant,
    onSurfaceVariant = WebColors.onSurfaceVariant,
    surfaceTint = WebColors.surfaceTint,
    inverseSurface = WebColors.inverseSurface,
    inverseOnSurface = WebColors.inverseOnSurface,
    error = WebColors.error,
    onError = WebColors.onError,
    errorContainer = WebColors.errorContainer,
    onErrorContainer = WebColors.onErrorContainer,
    outline = WebColors.outline,
    outlineVariant = WebColors.outlineVariant,
    surfaceBright = WebColors.surfaceBright,
    surfaceDim = WebColors.surfaceDim,
    surfaceContainer = WebColors.surfaceContainer,
    surfaceContainerHigh = WebColors.surfaceContainerHigh,
    surfaceContainerHighest = WebColors.surfaceContainerHighest,
    surfaceContainerLow = WebColors.surfaceContainerLow,
    surfaceContainerLowest = WebColors.surfaceContainerLowest,
)

private val HeroTypography = Typography().run {
    fun TextStyle.headline() = copy(fontFamily = Headline, fontWeight = FontWeight.Bold)
    fun TextStyle.body() = copy(fontFamily = Body, fontWeight = FontWeight.Medium)
    fun TextStyle.label() = copy(fontFamily = Body, fontWeight = FontWeight.Bold)
    Typography(
        displayLarge = displayLarge.headline(),
        displayMedium = displayMedium.headline(),
        displaySmall = displaySmall.headline(),
        headlineLarge = headlineLarge.headline(),
        headlineMedium = headlineMedium.headline(),
        headlineSmall = headlineSmall.headline(),
        titleLarge = titleLarge.headline(),
        titleMedium = titleMedium.label(),
        titleSmall = titleSmall.label(),
        bodyLarge = bodyLarge.body(),
        bodyMedium = bodyMedium.body(),
        bodySmall = bodySmall.body(),
        labelLarge = labelLarge.label(),
        labelMedium = labelMedium.label(),
        labelSmall = labelSmall.label(),
    )
}

private val HeroShapes = Shapes(
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(24.dp),
    extraLarge = RoundedCornerShape(32.dp),
)

@Composable
fun LittleHeroesTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = HeroColors, typography = HeroTypography, shapes = HeroShapes, content = content)
}
