package com.littleheroes.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class SnapshotCacheTest {
    @Test
    fun `metadata-only snapshot reuses previously mapped docs while emitting updated fromCache`() {
        val cache = SnapshotCache()
        var mapCalls = 0
        val initialDocs = listOf(Doc("m1", mapOf("text" to "Hi")), Doc("m2", mapOf("text" to "Hello")))

        val first = cache.read(hasDocumentChanges = true, fromCache = true) {
            mapCalls++
            initialDocs
        }
        assertTrue(first.fromCache)
        assertSame(initialDocs, first.value)
        assertEquals(1, mapCalls)

        val metadataOnly = cache.read(hasDocumentChanges = false, fromCache = false) {
            mapCalls++
            error("Mapper should not run on metadata-only snapshots")
        }
        assertFalse(metadataOnly.fromCache)
        assertSame(initialDocs, metadataOnly.value)
        assertEquals(1, mapCalls)
    }

    @Test
    fun `first snapshot maps even when documentChanges is empty, then reuses on metadata-only update`() {
        val cache = SnapshotCache()
        var mapCalls = 0
        val empty = emptyList<Doc>()

        val first = cache.read(hasDocumentChanges = false, fromCache = true) {
            mapCalls++
            empty
        }
        assertTrue(first.fromCache)
        assertSame(empty, first.value)
        assertEquals(1, mapCalls)

        val second = cache.read(hasDocumentChanges = false, fromCache = false) {
            mapCalls++
            error("Mapper should not run on server empty confirmation")
        }
        assertFalse(second.fromCache)
        assertSame(empty, second.value)
        assertEquals(1, mapCalls)
    }

    @Test
    fun `document changes remap and update the cached list`() {
        val cache = SnapshotCache()
        var mapCalls = 0
        val firstDocs = listOf(Doc("m1", mapOf("text" to "First")))
        val updatedDocs = listOf(Doc("m2", mapOf("text" to "Second")), Doc("m1", mapOf("text" to "First")))

        cache.read(hasDocumentChanges = true, fromCache = true) {
            mapCalls++
            firstDocs
        }
        val changed = cache.read(hasDocumentChanges = true, fromCache = true) {
            mapCalls++
            updatedDocs
        }
        val confirmed = cache.read(hasDocumentChanges = false, fromCache = false) {
            mapCalls++
            error("Mapper should not run on metadata-only ack")
        }

        assertEquals(2, mapCalls)
        assertSame(updatedDocs, changed.value)
        assertSame(updatedDocs, confirmed.value)
        assertFalse(confirmed.fromCache)
    }
}
