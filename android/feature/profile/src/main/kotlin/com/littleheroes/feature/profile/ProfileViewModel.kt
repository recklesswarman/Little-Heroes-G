package com.littleheroes.feature.profile

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.littleheroes.core.camera.toHeroPicture
import com.littleheroes.core.data.HeroException
import com.littleheroes.core.data.HeroServices
import com.littleheroes.core.data.KidItem
import com.littleheroes.core.data.Pet
import kotlinx.coroutines.launch
import java.io.IOException
import java.util.UUID

internal class ProfileViewModel(private val services: HeroServices, private val kidId: String) : ViewModel() {
    val kids = services.kid.profile.kids
    val pets = services.kidPets.pets(kidId)
    val shop = services.kidShop.shop(kidId)

    /** What is being saved: a look or a pet, by its ID. */
    var saving by mutableStateOf<String?>(null)
        private set

    /** The last look or pet couldn't be saved. */
    var failed by mutableStateOf(false)
        private set

    fun wear(look: KidItem) = save(look.id) { services.kidShop.use(kidId, look, UUID.randomUUID().toString()) }

    fun bring(pet: Pet, onDone: () -> Unit) = save(pet.id, onDone) { services.kidPets.pick(kidId, pet.id) }

    private fun save(id: String, onDone: () -> Unit = {}, action: suspend () -> Unit) {
        if (saving != null) return
        saving = id
        failed = false
        viewModelScope.launch {
            try {
                action()
                onDone()
            } catch (_: HeroException) {
                failed = true
            } finally {
                saving = null
            }
        }
    }
}

/** The photo a kid is looking at. It stays in memory and goes nowhere until the kid says so. */
internal class PhotoViewModel(private val services: HeroServices) : ViewModel() {
    var photo by mutableStateOf<Bitmap?>(null)
        private set
    var isBusy by mutableStateOf(false)
        private set

    /** The last one couldn't be taken or opened. */
    var failed by mutableStateOf(false)
        private set

    fun photoFrom(source: suspend () -> Bitmap) = work { photo = source() }

    fun drop() {
        photo = null
        failed = false
    }

    fun use(onDone: () -> Unit) {
        val chosen = photo ?: return
        work {
            services.kid.profile.setPicture(chosen.toHeroPicture())
            onDone()
        }
    }

    private fun work(action: suspend () -> Unit) {
        if (isBusy) return
        isBusy = true
        failed = false
        viewModelScope.launch {
            try {
                action()
            } catch (_: IOException) {
                failed = true
            } catch (_: HeroException) {
                failed = true
            } finally {
                isBusy = false
            }
        }
    }
}
