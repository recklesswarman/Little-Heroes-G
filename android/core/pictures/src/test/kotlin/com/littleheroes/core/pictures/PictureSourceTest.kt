package com.littleheroes.core.pictures

import com.littleheroes.core.data.WEB_ORIGIN
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class PictureSourceTest {
    private fun source(url: String) = pictureSource(RuntimeEnvironment.getApplication().assets, url)

    @Test
    fun `the web's own pictures come from inside the app`() {
        val inside = "file:///android_asset/web/assets/rewards/hero_cape.svg"
        assertEquals(inside, source("/assets/rewards/hero_cape.svg"))
        assertEquals(inside, source("$WEB_ORIGIN/assets/rewards/hero_cape.svg?v=12"))
        assertEquals("file:///android_asset/web/assets/pets/rex.webp", source("$WEB_ORIGIN/assets/pets/rex.webp"))
    }

    @Test
    fun `other pictures keep their address`() {
        assertEquals("$WEB_ORIGIN/assets/new.webp", source("/assets/new.webp"))
        assertEquals("https://example.com/a.svg", source("https://example.com/a.svg"))
        assertEquals("data:image/png;base64,AAAA", source("data:image/png;base64,AAAA"))
    }
}
