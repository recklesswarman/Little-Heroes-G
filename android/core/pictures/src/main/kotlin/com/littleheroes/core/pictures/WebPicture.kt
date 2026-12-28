package com.littleheroes.core.pictures

import android.content.Context
import android.content.res.AssetManager
import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.SingletonImageLoader
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.size.Size
import coil3.svg.SvgDecoder
import coil3.toBitmap
import com.littleheroes.core.data.WEB_ORIGIN
import java.io.IOException

/**
 * A picture of the web app, or one a parent added. The web's own pictures are inside the app, so
 * they show without a connection. [description] is null when the words beside it say the same.
 */
@Composable
fun WebPicture(
    url: String,
    description: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Fit,
) {
    val context = LocalContext.current
    val request = remember(context, url) {
        ImageRequest.Builder(context)
            .data(pictureSource(context.assets, url))
            .apply { if (url.substringBefore('?').endsWith(".svg")) decoderFactory(SvgDecoder.Factory()) }
            .build()
    }
    AsyncImage(request, description, modifier, contentScale = contentScale)
}

/**
 * A picture of the web app as points in memory, to draw parts of. Null when it can't be read.
 *
 * @param size its longest side, for a picture that is drawn at any size (.svg)
 */
suspend fun loadWebPicture(context: Context, url: String, size: Int? = null): Bitmap? {
    val request = ImageRequest.Builder(context)
        .data(pictureSource(context.assets, url))
        .size(if (size == null) Size.ORIGINAL else Size(size, size))
        .allowHardware(false)
        .apply { if (url.substringBefore('?').endsWith(".svg")) decoderFactory(SvgDecoder.Factory()) }
        .build()
    return (SingletonImageLoader.get(context).execute(request) as? SuccessResult)?.image?.toBitmap()
}

/** The copy inside the app when there is one, or else the address itself. */
internal fun pictureSource(assets: AssetManager, url: String): String {
    val path = when {
        url.startsWith("$WEB_ORIGIN/") -> url.removePrefix("$WEB_ORIGIN/")
        url.startsWith("/") && !url.startsWith("//") -> url.trimStart('/')
        else -> return url
    }.substringBefore('?')
    val isInside = try {
        assets.open("web/$path").close()
        true
    } catch (_: IOException) {
        false
    }
    return if (isInside) "file:///android_asset/web/$path" else "$WEB_ORIGIN/$path"
}
