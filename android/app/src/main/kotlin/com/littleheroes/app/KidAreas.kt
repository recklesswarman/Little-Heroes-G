package com.littleheroes.app

import com.littleheroes.core.kid.KidArea
import com.littleheroes.core.kid.KidEntry
import com.littleheroes.feature.arcade.arcadeEntry
import com.littleheroes.feature.brushing.brushingEntry
import com.littleheroes.feature.herohq.heroHqEntry
import com.littleheroes.feature.learning.learningEntry
import com.littleheroes.feature.map.mapEntry
import com.littleheroes.feature.pets.petsEntry
import com.littleheroes.feature.profile.profileEntry
import com.littleheroes.feature.quests.questsEntry
import com.littleheroes.feature.rexchat.rexChatEntry
import com.littleheroes.feature.shop.shopEntry
import com.littleheroes.feature.stories.storiesEntry

/** Every area of the kids' side. Each is filled in its own module, so this list stays as it is. */
internal fun kidEntry(area: KidArea): KidEntry = when (area) {
    KidArea.Quests -> questsEntry
    KidArea.Map -> mapEntry
    KidArea.Pets -> petsEntry
    KidArea.Shop -> shopEntry
    KidArea.Arcade -> arcadeEntry
    KidArea.Learning -> learningEntry
    KidArea.Stories -> storiesEntry
    KidArea.Profile -> profileEntry
    KidArea.HeroHq -> heroHqEntry
    KidArea.Brushing -> brushingEntry
    KidArea.RexChat -> rexChatEntry
}
