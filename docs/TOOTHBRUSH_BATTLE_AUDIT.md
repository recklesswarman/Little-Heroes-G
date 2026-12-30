# Toothbrush Boss Battle — Audit & Polish-Up Plan

> This audit describes the battle before its December 2026 rebuild. The battle now lives in `src/battle/` and `src/views/BattleView.js`; the services named below are gone.

**Date:** 2026-12-10
**Scope:** `src/views/BattleView.js` (3,283 lines), `src/state/store.js` (`completeToothbrushBattle` / colosseum state), `src/services/brushVisionTracker.js`, `boss3DService.js`, `hanaBattle3DService.js`, `src/data/hygieneBossesData.js`.
**Method:** Full source read of the timer/sensor/reward code paths, git history review, and a live end-to-end Playwright run against the local dev server (`npm run dev`) with Chromium's fake camera/mic device, plus a second run with no media device at all (permission/hardware-denied path). Battles were run against Dj's real household (`HERO-8842`); every test session's writes were rejected by Firestore security rules (`permission-denied`, confirmed harmless — see Finding 5), so no real reward data was altered in the cloud. All local in-memory/localStorage state changes from testing are confined to this sandbox and will be discarded with the container.

No code was changed. This file is the deliverable for review.

---

## 1. Bugs & Regressions

### 1.1 [Medium] Voice recognizer has no restart-on-end handling
**File:** `src/views/BattleView.js:1309-1353` (`initBattleVoiceRecognition`)
Chrome's `SpeechRecognition`, even with `continuous: true`, stops itself after a period of silence or on certain errors (`no-speech`, `audio-capture`, network hiccups). There is no `rec.onend` handler, so once it stops, voice commands ("shield up", "blast") go dead for the rest of the battle with no retry and no UI indication — the kid just stops being able to trigger shield/blast by voice, silently.
**Fix:** add an `onend` handler that calls `initBattleVoiceRecognition()` again while `isBattleRunning && !isBattlePaused`, with a short cap/backoff so a persistent `not-allowed` error doesn't spin-loop.

### 1.2 [Medium] No tab-visibility / backgrounding handling anywhere in the battle loop
**File:** `src/views/BattleView.js` (battle 1 Hz loop at `1809-1993`, bomb timer `1801-1806`, auto-assist `1769-1798`)
There is no `visibilitychange` listener anywhere in the file. All timing (`battleTimer`, `bombTimer`, `autoAssistInterval`, `motionCheckInterval`) is driven by plain `setInterval` ticks that decrement `secondsRemaining` by 1 each call, rather than being anchored to a wall-clock deadline. Browsers throttle (and on mobile, can fully suspend) `setInterval` in backgrounded tabs/apps, and camera/mic tracks are commonly paused by the OS when a PWA is backgrounded. If a kid briefly switches app (notification, home button, phone call) mid-battle:
- the on-screen countdown drifts from real elapsed time (it will run *slow*, not fast, since ticks are throttled/skipped — so "2-minute" battles can quietly run noticeably longer in wall-clock time), and
- camera/mic/voice can stop producing input with no detection (see 1.3), leaving the kid stuck relying on auto-assist with no explanation.
**Fix:** derive `secondsRemaining` from `totalDuration - Math.floor((Date.now() - battleStartedAtMs) / 1000)` each tick instead of decrementing, and add a `visibilitychange` listener that pauses sensors/voice (not reward math) while the document is hidden, mirroring the existing `abandonBattleIfRunning()` teardown pattern already used for in-app navigation.

### 1.3 [Medium] No detection/recovery when an active camera track dies mid-battle
**File:** `src/views/BattleView.js:1390-1416` (`startOpticalMotionTracker`), acquisition path `1030-1178`
The initial camera/mic acquisition chain (atomic video+audio → video-only → basic video → audio-only → manual fallback) is well-built and has abort-token guards against stale re-entrancy. But once a stream is live, there's no `track.onended`/`stream.oninactive` listener anywhere. `startOpticalMotionTracker`'s 1 Hz check simply does nothing when `video.readyState < 2` or `video.paused` — it has no `else` branch to detect "the stream died" and recover. In production (not reproducible from this sandbox's software renderer, but visible in the log as a correlation), a dropped track would silently stop registering brush strokes with no fallback to audio/manual mode and no "camera disconnected, switching modes" message.
**Fix:** attach `track.onended = () => reacquireOrFallback()` for every track on `videoStream`/`audioStream` right after acquisition, so a mid-battle camera loss re-runs the same fallback chain instead of going silently stale.

### 1.4 [Low, unconfirmed — recommend a regression test] One observed instance of a reload landing in a fresh battle instead of the victory screen
During the very first full-duration live run, reloading immediately after the victory screen appeared (confetti, trophy, level-up) came back into a **brand-new battle already in progress** (fresh 02:00 timer, boss healed to 100%) instead of the dashboard/victory state. This is exactly the class of single-device state-clobbering bug the project hit before (PR #108, boss reverting mid-battle).
I repeated the test twice more, once polling the on-screen timer down to `00:00` and reading `store.getBossColosseumState()` and the raw `localStorage` payload directly before reloading — both times `hasAwardedVictory`/`isVictoryModalOpen` were `true` in memory, correctly persisted to `localStorage` (`saveState()` writes `localStorage` synchronously before any cloud push — store.js:1734-1751), and correctly restored after reload, with `attachBattleListeners()`'s auto-launch guard (`BattleView.js:2764`) correctly staying out of the way.
I could not reproduce it a second time, and the first occurrence coincided with a `502 Bad Gateway` resource failure and repeated WebGL "GPU stall due to ReadPixels" warnings logged at the same timestamp, which points to a resource/rendering hiccup in the test sandbox rather than a logic bug. Given the stakes (a real duplicate-battle/duplicate-reward-adjacent bug class), I'd still like a permanent automated regression test that: completes a battle, reloads, and asserts the victory modal/`hasAwardedVictory` survive — cheap insurance either way.

### 1.5 [Low] No mid-battle pause/resume feature exists for the player
**File:** `src/views/BattleView.js` — `isBattlePaused` only flips to `true` at battle end (`concludeVictory` line 2540, `quitBattle` line 2648) or is reset at battle start (`startBattle` line ~1668) and on teardown (`abandonBattleIfRunning` line 2713). It is never set `true` *during* an active battle and there's no pause button in the markup.
The audit asked me to verify "pause/resume mid-phase," but there's nothing to exercise — this is a missing feature, not a broken one. Flagging so Dj can decide whether a pause button (for a knock at the door, a sibling interruption, etc.) is worth adding, since right now quitting mid-battle is the only option and it forfeits the attempt (by design, per the existing code comments: "quitting early stays an incentive to finish").

### 1.6 [Low] Repeated Firestore sync failures are retried forever with no backoff or user-facing signal
Every test session (fresh anonymous auth, as this sandbox has no paired household credentials) logged `[sync] push failed permission-denied` paired with a "real-time cloud sync received" message roughly once per second, indefinitely, for the whole session including mid-battle. This didn't affect gameplay — all reward/state math is computed and persisted locally first, and the UI never surfaced an error — but on a real device, a similar persistent-permission/auth failure (e.g., a revoked or expired device credential) would retry silently forever with no backoff and no "this device isn't syncing" indicator, which could mask a real pairing problem for days.
**Fix:** after N consecutive push failures of the same error code, back off (exponential, capped) and surface a small non-blocking "sync paused" indicator rather than retrying every second forever.

---

## 2. What Already Works Well (confirmed by the live run)

- **Full battle lifecycle**: launch → intro countdown → 4-quadrant zone pacing with coach voice-overs → caramel-bomb "deflect" events → mini-challenges → finale sparkle phase → boss defeat → victory modal → trophy unlock → level-up (crossed 2 levels, +100 bonus tokens) all fired correctly in one real-time 2-minute run.
- **Reward math & duplicate-payout guard**: `completeToothbrushBattle()` (`store.js:3417`) guards against double-minting with `hasAwardedVictory`/`victoryReward` (line 3420) and separately gates coins/XP/sparks to `0` for a same-day repeat battle via `hasTaskPaidOutToday` (line 3499) — tested directly and confirmed correct.
- **Camera/mic/voice fallback chain**: tested with zero media devices present at all (`NotFoundError`) — the app correctly fell through atomic video+audio → video-only → basic video → audio-only → "Non-Camera Hero Shield Mode," and remained fully playable via tap/scrub with the HUD clearly labeled "Non-Camera Mode."
- **Teardown on quit/navigate-away**: `stopBattleSensorsAndTimers()`/`abandonBattleIfRunning()` (lines 2597, 2710) already clear every interval/timeout and stop all media tracks — this was clearly hardened in a prior pass (per inline comments referencing earlier orphaned-interval and stray-animation-frame bugs) and held up under testing.
- **Cloud-sync exclusion list**: `bossColosseum` and `selectedBossId` are already excluded from blind remote-snapshot overwrites in `hydrateFromCloud()` (store.js:8861-8927), consistent with the PR #108 fix in project memory — no regression found there.

---

## 3. Timer, Media & Persistence Hardening (recommended, not yet built)

1. Switch the 1 Hz battle loop to a wall-clock deadline instead of a decrementing counter (fixes drift under throttling — 1.2).
2. Add a `visibilitychange` listener to pause sensors/voice while backgrounded, without touching reward state (1.2).
3. Add `track.onended` recovery for the active camera/mic stream (1.3).
4. Add `rec.onend` restart handling for `SpeechRecognition` (1.1).
5. Add a regression test: complete a battle → reload → assert victory state survives (1.4).
6. Add backoff + a small "not syncing" indicator for repeated Firestore permission failures (1.6).

## 4. Gameplay, Pacing & UX Polish (ideas, lower priority)

- A visible mid-battle pause (quick, no reward penalty) for real-world interruptions, if Dj wants it (ties to 1.5).
- A one-time toast/banner the first time a battle falls back to Non-Camera Mode, so a parent understands why (currently only a small persistent HUD badge).
- Surfacing the *existing* 8-boss roadmap polish items already decided on 2026-11-20 (damage stages, streak meter, dodge warnings, unlock shop, etc.) — per project memory, these were scoped as 3 themed PRs (Visual, Mechanics, Audio/Progression) and are still outstanding; this audit doesn't duplicate that plan.

## 5. Phased Execution Roadmap (once approved)

| Phase | Items | Verification |
|---|---|---|
| 1 — Correctness | 1.1 (voice `onend`), 1.3 (camera `onended` recovery) | Playwright run: let recognizer run past Chrome's silence timeout; kill a track mid-battle and confirm fallback re-triggers |
| 2 — Robustness | 1.2 (wall-clock timer + visibility pause), 1.6 (sync backoff) | Simulate `document.hidden`, confirm timer stays wall-clock-accurate on resume; force repeated permission-denied and confirm backoff/indicator |
| 3 — Safety net | 1.4 (reload-after-victory regression test) | Add to `scratch/` suite, run via `node scratch/run_all_tests.js` |
| 4 — UX polish | 2.x items, Dj's call on 1.5 (pause button) | Manual + Playwright screenshot review |

---

**Nothing above has been implemented.** Awaiting your go-ahead on which phases/items to proceed with, and whether you want the pause button (1.5) added at all.
