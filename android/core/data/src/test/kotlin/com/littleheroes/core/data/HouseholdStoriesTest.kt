package com.littleheroes.core.data

import com.littleheroes.core.contract.Pronouns
import com.littleheroes.core.contract.SafetyKind
import com.littleheroes.core.contract.StoryAge
import com.littleheroes.core.contract.StoryMood
import com.littleheroes.core.contract.StoryProfile
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class HouseholdStoriesTest {
    private val juniper = Kid("hero_1", "Juniper")
    private val own = "deviceId" to "dev_this"

    @Test
    fun `a kid's stories come from their profile`() = runTest {
        val setup = Setup(this)
        setup.documents.put(
            "$HOME/heroes/hero_1",
            "storyProfile" to mapOf("ageBand" to "7-8", "tone" to "cozy", "pronouns" to "she", "petPronouns" to "it"),
            "storyMemory" to mapOf("recurringCharacters" to listOf(mapOf("name" to "Pip", "role" to "firefly", "trait" to "shy", "count" to 1L, "lastSeen" to 5L))),
        )
        setup.documents.put("$HOME/heroes/hero_2", "storyMemory" to mapOf("ledger" to listOf(mapOf("id" to "story_1", "t" to 5L))))
        setup.documents.put("$HOME/heroes/hero_3", "storyMemory" to mapOf("ledger" to listOf(mapOf("id" to "story_1", "t" to 5L)), "clearedAt" to 9L))
        val kids = setup.services.storyControls.kids.first()
        assertEquals(StoryProfile(StoryAge.Sevens, StoryMood.Cozy, Pronouns.She, Pronouns.It), kids.getValue("hero_1").profile)
        assertEquals(listOf(StoryFriend("Pip", "firefly", "shy")), kids.getValue("hero_1").friends)
        assertTrue(kids.getValue("hero_2").hasMemory)
        assertEquals(KidStories(), kids.getValue("hero_3"))
    }

    @Test
    fun `topics blocked only for Rex are shown too`() = runTest {
        val setup = Setup(this)
        setup.documents.put(
            HOME,
            "parentSettings" to mapOf(
                "storyControls" to mapOf("avoidTopics" to listOf("Spiders", 4, "x"), "researchEnabled" to false, "parentIdeas" to listOf("A sleepy owl.")),
                "restrictedTopics" to listOf("spiders", "needles"),
                "storySafetyLog" to listOf(mapOf("t" to 5L, "kind" to "wish-blocked", "heroId" to "hero_1", "reason" to "wish-filtered"), mapOf("kind" to "new-kind")),
            ),
        )
        val family = setup.services.storyControls.family.first()
        assertEquals(listOf("spiders", "needles"), family.blockedTopics)
        assertEquals(listOf("A sleepy owl."), family.ideas)
        assertFalse(family.freshIdeas)
        assertEquals(listOf(SafetyKind.WishBlocked), family.safetyLog.map { it.kind })
    }

    @Test
    fun `events from before the log was cleared stay away`() = runTest {
        val setup = Setup(this)
        val event = { t: Long, kind: String -> mapOf("t" to t, "kind" to kind, "heroId" to "hero_1", "reason" to "wish-filtered") }
        setup.documents.put(
            HOME,
            "parentSettings" to mapOf(
                "storySafetyLog" to listOf(event(4, "wish-blocked"), event(5, "wish-blocked"), event(6, "chat-reply-blocked")),
                "storySafetyLogClearedAt" to 5L,
            ),
        )
        assertEquals(listOf(6L), setup.services.storyControls.family.first().safetyLog.map { it.at })
    }

    @Test
    fun `settings nobody changed have the web's defaults`() = runTest {
        val setup = Setup(this)
        setup.documents.put(HOME, "name" to "Test family")
        assertEquals(FamilyStories(), setup.services.storyControls.family.first())
    }

    @Test
    fun `only what changed is sent, and never around the server`() = runTest {
        val setup = Setup(this)
        setup.documents.put(HOME, "parentSettings" to emptyMap<String, Any>())
        setup.unlocked()
        val before = setup.documents.saved.value
        with(setup.services.storyControls) {
            changeProfile(juniper, StoryProfileChange(mood = StoryMood.Silly))
            changeProfile(juniper, StoryProfileChange())
            forgetFriend(juniper, StoryFriend("Pip"))
            clearMemory(juniper)
            blockTopic("spiders")
            removeIdea("A sleepy owl.")
            setFreshIdeas(false)
            clearSafetyLog()
        }
        assertEquals(
            listOf(
                mapOf("heroId" to "hero_1", "storyProfile" to mapOf("tone" to "silly"), own),
                mapOf("heroId" to "hero_1", "storyMemory" to mapOf("removeFriendId" to "Pip"), own),
                mapOf("heroId" to "hero_1", "storyMemory" to mapOf("clear" to true), own),
                mapOf("ops" to listOf(mapOf("list" to "blockedTopics", "op" to "add", "value" to "spiders")), own),
                mapOf("ops" to listOf(mapOf("list" to "parentIdeas", "op" to "remove", "value" to "A sleepy owl.")), own),
                mapOf("patch" to mapOf("storyControls" to mapOf("researchEnabled" to false)), own),
                mapOf("ops" to listOf(mapOf("op" to "clearStorySafetyLog")), own),
            ),
            setup.server.calls.map { it.args },
        )
        assertEquals(List(3) { "saveKidLearning" } + List(4) { "saveParentSettings" }, setup.server.actions())
        assertEquals(before, setup.documents.saved.value)
    }

    @Test
    fun `unblocking a topic waits for the PIN`() = runTest {
        val setup = Setup(this)
        setup.serverUnlocksWith1234()
        val job = backgroundScope.launch { setup.services.storyControls.unblockTopic("spiders") }
        runCurrent()
        assertTrue(setup.server.actions().isEmpty())
        assertEquals(listOf(WaitingTask(ParentTask.ChangeStories)), setup.services.unlock.waitingTasks.value)
        job.cancel()
    }
}
