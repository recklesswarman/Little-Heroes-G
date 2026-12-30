package com.littleheroes.core.pictures

import com.littleheroes.core.data.WEB_ORIGIN
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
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
    fun `every pet of the web has a cut-out and other pictures have none`() {
        val assets = RuntimeEnvironment.getApplication().assets
        val pets = assets.list("web/assets/pets")!!.toList() - "sanctuary_selector.webp"
        assertEquals(24, pets.size)
        assertEquals(pets.map { "file:///android_asset/cutouts/$it" }, pets.map { cutoutOf(assets, "/assets/pets/$it") })
        assertNull(cutoutOf(assets, "https://example.com/assets/pets/rex.webp"))
        assertNull(cutoutOf(assets, "data:image/png;base64,AAAA"))
    }

    @Test
    fun `other pictures keep their address`() {
        assertEquals("$WEB_ORIGIN/assets/new.webp", source("/assets/new.webp"))
        assertEquals("https://example.com/a.svg", source("https://example.com/a.svg"))
        assertEquals("data:image/png;base64,AAAA", source("data:image/png;base64,AAAA"))
    }
}
