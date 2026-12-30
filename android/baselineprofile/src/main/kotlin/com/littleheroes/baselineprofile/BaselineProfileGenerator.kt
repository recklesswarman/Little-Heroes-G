package com.littleheroes.baselineprofile

import android.content.Intent
import androidx.benchmark.macro.MacrobenchmarkScope
import androidx.benchmark.macro.junit4.BaselineProfileRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Generates the Baseline Profile and Startup Profile for Little Heroes.
 *
 * Expects the emulator to be signed into a throwaway `@example.com` test household.
 * Pass `-Pandroid.testInstrumentationRunnerArguments.parentPin=<pin>` if the test household has a parent PIN.
 */
@RunWith(AndroidJUnit4::class)
class BaselineProfileGenerator {
    @get:Rule
    val rule = BaselineProfileRule()

    @Test
    fun startup() {
        rule.collect(
            packageName = PACKAGE_NAME,
            includeInStartupProfile = true,
        ) {
            dismissSystemAnrIfPresent()
            pressHome()
            startActivityAndWait()
            device.waitForIdle()
        }
    }

    @Test
    fun userJourneys() {
        val parentPin = InstrumentationRegistry.getArguments().getString("parentPin").orEmpty()
        rule.collect(
            packageName = PACKAGE_NAME,
            includeInStartupProfile = false,
        ) {
            dismissSystemAnrIfPresent()
            pressHome()
            startActivityAndWait()
            ensureKidSide()

            // 1. Quests
            device.wait(Until.hasObject(By.text("Quests")), TIMEOUT_MS)
            scrollIfPossible()

            // 2. Shop
            clickAndSettle("Shop")
            scrollIfPossible()

            // 3. Pets
            clickAndSettle("Pets")
            scrollIfPossible()

            // 4. Arcade
            clickAndSettle("Arcade")
            scrollIfPossible()

            // 5. Brushing battle
            clickAndSettle("Quests")
            val battle = device.findObject(By.text("Battle"))
            if (battle != null) {
                battle.click()
            } else {
                val intent = Intent(Intent.ACTION_MAIN).apply {
                    setClassName(PACKAGE_NAME, "$PACKAGE_NAME.MainActivity")
                    putExtra("com.littleheroes.push.KIND", "message")
                    putExtra("com.littleheroes.push.BRUSH", "yes")
                }
                startActivityAndWait(intent)
            }
            device.waitForIdle()
            Thread.sleep(2_000)
            device.pressBack()
            device.wait(Until.hasObject(By.text("Quests")), TIMEOUT_MS)

            // 6. Parent's Inbox
            val parentsButton = checkNotNull(device.wait(Until.findObject(By.desc("Parents")), TIMEOUT_MS)) {
                "Expected 'Parents' button not found"
            }
            parentsButton.click()
            device.waitForIdle()
            if (parentPin.isNotEmpty()) {
                unlockParentIfPrompted(parentPin)
            }
            check(device.wait(Until.hasObject(By.text("Inbox")), TIMEOUT_MS)) {
                "Expected 'Inbox' page not found after opening Parents"
            }
            device.waitForIdle()

            // Return to Kid side so the next iteration starts as a kid.
            switchToKidSideFromParent()
        }
    }

    private fun MacrobenchmarkScope.dismissSystemAnrIfPresent() {
        device.findObject(By.text("Wait"))?.click()
    }

    private fun MacrobenchmarkScope.ensureKidSide() {
        device.waitForIdle()
        device.findObject(By.text("A kid"))?.let {
            it.click()
            device.waitForIdle()
        }
        if (device.hasObject(By.text("Inbox")) && device.hasObject(By.text("More"))) {
            switchToKidSideFromParent()
        }
        if (device.hasObject(By.text("Who is playing?"))) {
            device.findObject(By.clickable(true))?.click()
            device.waitForIdle()
        }
    }

    private fun MacrobenchmarkScope.switchToKidSideFromParent() {
        val moreTab = checkNotNull(device.wait(Until.findObject(By.text("More")), TIMEOUT_MS)) {
            "Expected 'More' tab not found on Parent side"
        }
        moreTab.click()
        device.waitForIdle()
        repeat(3) {
            if (device.hasObject(By.text("Open the kids' screens"))) return@repeat
            device.findObject(By.scrollable(true))?.scroll(Direction.DOWN, 0.8f)
            device.waitForIdle()
        }
        val openKidsButton = checkNotNull(device.findObject(By.text("Open the kids' screens"))) {
            "Expected 'Open the kids' screens' button not found"
        }
        openKidsButton.click()
        check(device.wait(Until.hasObject(By.text("Quests")), TIMEOUT_MS)) {
            "Expected 'Quests' page not found after switching to Kid side"
        }
        device.waitForIdle()
    }

    private fun MacrobenchmarkScope.unlockParentIfPrompted(pin: String) {
        if (!device.wait(Until.hasObject(By.text("1")), 2_000)) return
        for (digit in pin) {
            device.findObject(By.text(digit.toString()))?.click()
        }
        device.findObject(By.text("Unlock"))?.click()
            ?: device.findObject(By.text("Next"))?.click()
        device.waitForIdle()
    }

    private fun MacrobenchmarkScope.clickAndSettle(label: String) {
        val target = checkNotNull(device.wait(Until.findObject(By.text(label)), TIMEOUT_MS)) {
            "Expected page/tab '$label' not found"
        }
        target.click()
        device.waitForIdle()
        Thread.sleep(600)
    }

    private fun MacrobenchmarkScope.scrollIfPossible() {
        repeat(2) {
            try {
                device.findObject(By.scrollable(true))?.fling(Direction.DOWN) ?: return
                device.waitForIdle()
                device.findObject(By.scrollable(true))?.fling(Direction.UP)
                device.waitForIdle()
                return
            } catch (_: StaleObjectException) {
                device.waitForIdle()
            }
        }
    }

    private companion object {
        const val PACKAGE_NAME = "com.littleheroes.app"
        const val TIMEOUT_MS = 10_000L
    }
}
