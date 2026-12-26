package com.littleheroes.app

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.edit

enum class DeviceRole { Kid, Parent }

/** Who uses this device, remembered between starts. Null until someone answers. */
class DeviceRoleStore(context: Context) {
    private val saved = context.getSharedPreferences("device", Context.MODE_PRIVATE)
    private var current by mutableStateOf(DeviceRole.entries.find { it.name == saved.getString(KEY, null) })

    var role: DeviceRole?
        get() = current
        set(value) {
            current = value
            saved.edit { putString(KEY, value?.name) }
        }

    private companion object {
        const val KEY = "role"
    }
}
