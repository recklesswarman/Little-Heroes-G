package com.littleheroes.feature.learning

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import com.littleheroes.core.contract.WebData
import com.littleheroes.core.pictures.PetPicture as CutOutPet
import com.littleheroes.feature.learning.quiz.LearningGame
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** The built-in pet that helps. */
internal data class LearningPet(val id: String, val name: String, val picture: String) {
    companion object {
        private val all by lazy {
            WebData.load("story_voices").jsonObject.getValue("pets").jsonArray.map { it.jsonObject }.map { pet ->
                fun text(key: String) = pet[key]?.jsonPrimitive?.contentOrNull.orEmpty()
                LearningPet(text("id"), text("name"), text("picture"))
            }
        }

        /** Rex stands in for a pet the family made, which has no picture inside the app. */
        fun of(id: String?): LearningPet = all.find { it.id == id } ?: all.first()
    }
}

/** The pet, with some air around it. */
@Composable
internal fun PetPicture(pet: LearningPet, size: Dp, modifier: Modifier = Modifier) =
    CutOutPet("/${pet.picture}", modifier.size(size).padding(size / 10))

internal val LearningGame.scene: Int
    get() = when (id) {
        "rex_math_mountain" -> R.drawable.learning_scene_math_mountain
        "rex_number_dash" -> R.drawable.learning_scene_number_dash
        "rex_word_wall" -> R.drawable.learning_scene_word_wall
        "rex_reading_rocket" -> R.drawable.learning_scene_reading_rocket
        "phonics_forest" -> R.drawable.learning_scene_phonics_forest
        "science_lab" -> R.drawable.learning_scene_science_lab
        "shape_kingdom", "shape_shifter" -> R.drawable.learning_scene_shape_kingdom
        "emotion_safari" -> R.drawable.learning_scene_emotion_safari
        "rex_read_along" -> R.drawable.learning_scene_read_along
        else -> R.drawable.learning_scene_number_galaxy
    }
