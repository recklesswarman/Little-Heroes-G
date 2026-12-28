package com.littleheroes.core.testing

import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.GiftRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** No boxes until a test puts one there. */
class FakeGifts internal constructor(private val record: (String) -> Unit) : GiftRepository {
    val waiting = MutableStateFlow(emptyList<Gift>())

    override fun gifts(heroId: String) = waiting

    override suspend fun open(heroId: String, gift: Gift) {
        record("open ${gift.id}")
        waiting.update { all -> all.filter { it.id != gift.id } }
    }
}
