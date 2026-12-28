package com.littleheroes.feature.quests

import com.littleheroes.core.kid.KidEntry

/** The daily screen: today's habits and chores, the parent's message and answers. With a quest's ID it opens that quest's photo page. */
val questsEntry = KidEntry(ready = true) { scope, detail -> QuestsScreen(scope, photoOf = detail) }
