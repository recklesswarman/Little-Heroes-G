package com.littleheroes.feature.quests

import com.littleheroes.core.kid.KidEntry

/** The daily screen: today's habits and chores, the parent's message and answers. */
val questsEntry = KidEntry(ready = true) { scope, _ -> QuestsScreen(scope) }
