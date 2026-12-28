package com.littleheroes.core.data

import android.util.AtomicFile
import com.littleheroes.core.contract.PictureCheck
import com.littleheroes.core.contract.PictureVerdict
import com.littleheroes.core.contract.StoryLook
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

/** One picture of the kid and the pet. Every painting follows it, so both look the same in every story. */
@Serializable
internal data class SavedLook(
    /** `StoryLook.signature`: what it shows. */
    val shows: String,
    /** The upper part. With the whole picture, everyone in the stories would stand like in it. */
    val picture: String,
    /** The last one tried, also when an earlier one was better: trying again gives new pictures. */
    val attempt: Int,
    val isGood: Boolean = true,
    /** The kid wants to keep it. */
    val isKept: Boolean = false,
)

/** By kid, on this tablet only, as on the web. */
internal interface LookStore {
    fun load(): Map<String, SavedLook>
    fun save(looks: Map<String, SavedLook>)
}

internal class MemoryLooks(var saved: Map<String, SavedLook> = emptyMap()) : LookStore {
    override fun load() = saved
    override fun save(looks: Map<String, SavedLook>) {
        saved = looks
    }
}

internal class LooksFile(file: File) : LookStore {
    private val file = AtomicFile(file)
    private val json = Json { ignoreUnknownKeys = true }

    override fun load(): Map<String, SavedLook> = try {
        json.decodeFromString(file.readFully().decodeToString())
    } catch (_: IOException) {
        emptyMap() // Nothing painted yet.
    } catch (_: SerializationException) {
        emptyMap()
    }

    override fun save(looks: Map<String, SavedLook>) {
        try {
            val stream = file.startWrite()
            try {
                stream.write(json.encodeToString(looks).toByteArray())
                file.finishWrite(stream)
            } catch (_: IOException) {
                file.failWrite(stream)
            }
        } catch (_: IOException) {
            // It is painted again next time.
        }
    }
}

/** Who is in the picture. [outfit] is a phrase for the kid's avatar, empty for pajamas. */
internal data class LookOf(val kidId: String, val outfit: String, val petId: String, val species: String) {
    val signature = StoryLook.signature(kidId, outfit, petId, species)
    val petSkin = StoryLook.petSkin(kidId, petId, species)
}

/** Follows src/services/characterSheetService.js. */
internal class StoryLooks(
    private val home: KidHome,
    private val store: LookStore,
    private val shrink: Shrink,
    /** Asks the family's server. Throws [HeroException]. */
    private val ask: suspend (body: Fields, path: String) -> Fields,
) {
    private val looks by lazy { MutableStateFlow(store.load()) }
    private val painting = ConcurrentHashMap<String, Deferred<Boolean>>()

    private fun saved(of: LookOf) = looks.value[of.kidId]?.takeIf { it.shows == of.signature }

    /** The picture to follow, painted now if there is none. Null when that doesn't work. */
    suspend fun reference(of: LookOf): String? {
        if (saved(of) == null) paint(of)
        return saved(of)?.picture
    }

    /** True when the picture of [of] didn't come out well and the kid hasn't said to keep it. */
    fun needsAnother(of: LookOf): Flow<Boolean> = looks.map { all -> all[of.kidId]?.let { it.shows == of.signature && !it.isGood && !it.isKept } == true }

    fun keep(of: LookOf) = change { all -> all[of.kidId]?.takeIf { it.shows == of.signature }?.let { all + (of.kidId to it.copy(isKept = true)) } ?: all }

    private fun change(how: (Map<String, SavedLook>) -> Map<String, SavedLook>) {
        looks.update(how)
        store.save(looks.value)
    }

    /** Goes on when the kid leaves the page. Whoever asks meanwhile waits for the same one. */
    suspend fun paint(of: LookOf): Boolean = painting.computeIfAbsent(of.signature) {
        home.scope.async {
            try {
                paintNow(of)
            } finally {
                painting.remove(of.signature)
            }
        }
    }.await()

    private suspend fun paintNow(of: LookOf): Boolean {
        val from = saved(of)?.let { it.attempt + 1 } ?: 0
        var best: SavedLook? = null
        for (attempt in from until from + TRIES) {
            val seed = StoryLook.seed(of.signature, attempt)
            // The server remembers a picture by its session, so every try needs its own.
            val body = mapOf("sessionId" to "look_$seed", "sceneType" to StoryScene.Journey.key, "prompt" to StoryLook.prompt(of.kidId, of.outfit, of.petId, of.species), "seed" to seed)
            val bytes = painted(body, ask) ?: break
            val whole = shrink(bytes, LOOK_SIDE, 1f) ?: break
            val isGood = !PictureCheck.isBadLook(verdictOn(whole), of.petSkin)
            if (best == null || isGood) best = SavedLook(of.signature, shrink(bytes, LOOK_SIDE, UPPER_PART) ?: whole, attempt, isGood)
            best = best.copy(attempt = attempt)
            if (isGood) break
        }
        val look = best ?: return false
        change { it + (of.kidId to look) }
        return true
    }

    /** Null when nobody could look: then the picture counts as fine. */
    suspend fun verdictOn(picture: String): PictureVerdict? = try {
        ask(mapOf("image" to picture, "householdCode" to home.account.ready().householdCode), CHECK_PATH)["verdict"].asFields()?.let {
            PictureVerdict(
                characters = it.number("characters")?.toInt(), isPosing = it["standingFacingViewer"] == true, hasLettering = it["hasLettering"] == true,
                hasPink = it["hasPinkOrPurple"] == true, petColor = it.text("petColour"), hasAnimal = it["hasAnimal"] as? Boolean,
            )
        }
    } catch (_: HeroException) {
        null
    }

    companion object {
        const val CHECK_PATH = "/api/gemini/picture-check"
        const val LOOK_SIDE = 480
        private const val UPPER_PART = 0.72f
        private const val TRIES = 3
    }
}

/** A real painting from the server, or null. */
internal suspend fun painted(body: Fields, ask: suspend (Fields, String) -> Fields): ByteArray? = try {
    val answer = ask(body, PAINT_PATH)
    paintedBytes(answer.text("imageUrl").takeIf { answer["isFallback"] != true })
} catch (_: HeroException) {
    null
}
