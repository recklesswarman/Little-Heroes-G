package com.littleheroes.core.testing

import com.littleheroes.core.data.Gift
import com.littleheroes.core.data.GiftRepository
import com.littleheroes.core.data.KidGoal
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/** No boxes until a test puts one there. */
class FakeGifts internal constructor(private val record: (String) -> Unit) : GiftRepository {
    val waiting = MutableStateFlow(emptyList<Gift>())

    /** No goals until a test sets some. */
    val goals = MutableStateFlow(emptyList<KidGoal>())

    override fun goals(heroId: String) = goals

    override fun gifts(heroId: String) = waiting

    override suspend fun open(heroId: String, gift: Gift) {
        record("open ${gift.id}")
        goals.update { all -> all.filter { it.gift?.id != gift.id } }
        waiting.update { all -> all.filter { it.id != gift.id } }
    }
}
