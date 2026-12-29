# Android app: who builds what

Several agents build the Android app at the same time: a lead, a Claude team and Antigravity. This page says who owns which part, so that nobody builds the same thing twice. The plan itself is in [ANDROID_APP_PLAN.md](ANDROID_APP_PLAN.md).

**The live list of who has what, and what is free, is the [task board, #1047](https://github.com/recklesswarman/Little-Heroes-G/issues/1047).** Where the two differ, the board is right.

## Rules for everyone

1. Before you start, run `git fetch --prune origin`, read this page on `origin/main`, the task board (#1047) and the open pull requests. Take only a task that is yours or that is under **Available** on the board, and say so on its issue before you start.
2. Work only in the files of your own task. If you need a change in somebody else's area, write it in your pull request's description instead of making it.
3. One task is one branch and one pull request. Put the task's number in the title, for example `A3: Android push alerts`. Open the pull request early: that is how others see that the task is taken.
4. Start from the newest `main`, and bring `main` in again before you ask for review. Never force-push or change somebody else's branch.
5. Look for an existing answer first. The app already has its own modules for data, sound, voice, pictures and design (`android/core/*`), and the server's rules are in `shared/ledger/`. Don't add a second one, or a new library, without asking.
6. Run the checks in `AGENTS.md` for what you changed. For the app that is `cd android && ./gradlew test lintDebug assembleDebug assembleRelease`. A change in `shared/ledger/` also needs `node scripts/sync-ledger-core.mjs`, `npm run lint` and `npm test`.
7. Never put a key, password, `google-services.json`, family name or household code in this repository. It is public.
8. Prices, rewards, permissions, security rules and anything that changes live data go to the lead before they are built. New screens need a sketch that the owner has approved.
9. Only the lead edits this page. Say in your pull request when a task is done, or what is in the way.
10. **Two hours without a sign of work make a task free** (the owner's rule of 29 December). A commit, a pull request or a comment is a sign, so push often and leave a line when something takes longer. The lead looks through the work first and writes down what is left. Then any agent may take it, from the branch that is there, on a branch of its own. Waiting for the owner, the lead, running checks or another task doesn't count.

## Who owns what

| Owner | Area | Now |
|---|---|---|
| Lead | Coordinates, reviews every pull request, and keeps this page | Checks finished work, app versions |
| The Claude team | The open tasks in the app, on the website and on the server that aren't Antigravity's | See the board (#1047) |
| Antigravity | Trying the app on emulators (A5), checking every digital item (G2), talking with Rex (R1) and a faster start (B1) | See the board (#1047) |

The four earlier Claude teams (Team 1 to 4) are paused. Where a task below names one of them, the Claude team has it now.

Shared files, such as `HouseholdKid.kt`, `KidRepositories.kt`, `FakeKidServices.kt`, `libs.versions.toml` and `ANDROID_APP_PLAN.md`: add your own lines, and don't move or reformat others'.

## Antigravity's tasks

Do them in this order. Don't merge: the lead checks each pull request first. Anything that writes to the live Firebase or Google Cloud project needs the owner's yes at that moment.

### A1. Finish the registration (#955)

- Bring in `main`, then run `node scripts/sync-ledger-core.mjs` and commit the changed `functions-ledger/src/core/androidApp.js`. Its missing copy is why `root-tests` fails.
- Fill in `google_server_client_id` in `android/feature/signin/src/main/res/values/config.xml` with the project's **web** client ID. It is public. The client secret is not: leave that out.
- Say in the pull request how the fingerprint was read (from which signing key, by which command), and that it isn't a debug key. Never show the key or its password.
- Done when `npm test` and the Android checks pass.

**Lead's check, 28 December:** nothing is left to change. It waits until the owner has a backup of the signing key and its password: GitHub's secrets can't be read back, and without the key an installed app can never be updated.

### A2. Remote Config (#954): finished by the lead

The app reads two values from Remote Config (`core/data/Switches.kt`): `min_android_version_code`, below which the app only asks for an update, and `android_resting_areas`, kid areas that are closed while something in them is broken. They are changed in the Firebase console, reach open apps within moments, and keep working offline. `/api/android/config` is gone, so the oldest version has one home. Nothing deploys `remote_config.json` by itself, because a deploy overwrites what was changed in the console.

- Left to do once, with the owner's yes: put the new template live (`npx firebase deploy --only remoteconfig`), which replaces the four unused values of version 1, and check that the Remote Config Realtime API is on.

### A3. Push alerts in the app

- The server side exists: `registerPush` and `unregisterPush` in `functions-ledger/src/push.ts`. Read it first and don't change it. It uses Firebase installation IDs, not the older tokens.
- Build a new module `android/core/push`: register after joining a household or signing in, unregister on sign-out, ask for the notification permission at a sensible moment, make the notification channels, show an alert, and open the right page when it is tapped.
- Don't add Firebase Analytics, and don't collect anything else about a child.
- Hook it into `android/app` with as few lines as possible; Team 1 owns that module and is told of it.
- Done when automatic tests cover it, and an alert arrives on an emulator with Google Play.

**Lead's check of #961, 28 December.** To change before it can be merged:

1. Alerts can't arrive yet. The device is never registered with Cloud Messaging by its installation ID. Add `<meta-data android:name="firebase_messaging_installation_id_enabled" android:value="true" />` to the application in the module's manifest, call `FirebaseMessaging.getInstance().register()` before `registerPush`, and implement `onRegistered(installationId)` in the service in place of `onNewToken`, so that a changed ID reaches the server. See "Migrate from tokens to FIDs" in Firebase's documentation.
2. A tapped alert opens its page again each time the activity is made again, for example when a tablet is turned: `onCreate` reads the same intent. Read it only when `savedInstanceState` is null, not when it was launched from the recent apps, and take the extras out once used. Test turning the tablet.
3. A parent's phone stops getting requests while it shows the kids' side, because it registers again as a kid's device. When the account is a parent's, keep it registered as a parent.
4. `MainActivity` can be started by other apps, so an alert's extras can be made up. They may open a page, but never change `device.role`. Open the page only when it belongs to the side that the device already shows.
5. `FirebasePushTransport` makes its own calls to `ledger`. Put `registerPush` and `unregisterPush` behind `Ledger` in `:core:data`, as every other action is, and drop the second transport.
6. Bring in `main`, and #955 first: Cloud Messaging needs the Android app ID.

### A4. Signed release builds

- Write a proposal first, in the pull request's description: a workflow that runs only from `main`, in a protected GitHub environment named `android-release`, and signs with the key from that environment's secrets. The owner adds the secrets; no agent sees them.
- Then the workflow and the signing lines in `android/app/build.gradle.kts`. Without the secrets, a build must still work unsigned, as now.

**Lead's check of #962, 28 December.** The approach is right: only from `main`, in the protected environment, and the secrets reach only the steps that need them. To change:

1. `workflow-lint` fails: shellcheck SC2012, `ls` in the "Verify APK signature" step. Use `find`.
2. Compare the certificate that `apksigner` prints with `ANDROID_CERT_SHA256` in `shared/ledger/androidApp.js`, and fail when they differ. Now any key passes.
3. The description says that the signed APK is uploaded, but no step does that. Leave it out, since artifacts of a public repository can be downloaded by anyone with an account, and correct the description. The download page comes later.
4. Run it by hand (`workflow_dispatch`) and once a week only, not at every push to `main`: a release is a decision.
5. Say in the description how `android-release` is protected: which branches may use it, and who must approve.

### A5. Try the app on an emulator

No Claude team can do this. Use a test household, never the family's own.

- Two emulators: a Galaxy Tab A9+ (1920 x 1200, 240 dpi, 4 GB, Android 16) as a kid and a OnePlus 13 (1440 x 3168, 640 dpi, so 360 x 792 dp) as the parent, and as a kid too.
- Go through joining, choosing a kid, quests, the brushing battle (does the song play, is there sound, does it stutter?), Dino Workout, the shop, pets, Hero HQ, the arcade, and approving from the parent's phone.
- Report each problem as one GitHub issue: what you did, what you saw, what you expected, a screenshot and the `logcat` lines. Give it the owner from the table above. Fix nothing in others' areas.
- Measure the battle's frame times with `adb shell dumpsys gfxinfo com.littleheroes.app.debug`.
- Do it again after each larger merge.

## New features

### S1. Spelling Words

**Asked for by the owner on 28 December.** Status: the sketch is approved (pictures in [docs/sketches/spelling-words](sketches/spelling-words/README.md)). Merged: storage and pay (#998), the parent's pages in the app (#1008), the reminder (#1015) and the kids' games (#1020). New words come home on Mondays, so the reminder comes on Monday at 6 PM. It is on from the start. Next: the website.

A tool that helps kids practise their spelling words of the week. The parent types the words, and the games use exactly those.

**For parents, in the Parent Portal**

- Add this week's words: one at a time, or a whole list pasted at once.
- Correct or remove one word, and clear out the old words to start a new week. Clearing asks first.
- Settings for the tool: at least on or off, and which games are used.

**For kids, among the learning games**

- Several short games with the same words. Ideas for the sketch: hear it and spell it, find the missing letter, put the letters in order, look, cover and spell, and find the right spelling.
- Each word can be heard, and words that went wrong come back sooner.
- With no words entered, it says so in a friendly way, and nothing is made up.

**What to build on**

- Today there is no spelling game and no list that a parent can fill in. The Word Wall (`src/data/wordWallData.js`, `shared/phonics.js`) uses its own fixed words.
- Speech, rewards, screen time, bedtime and the learning record work as in the other learning games. No new wallet rules without the lead.
- One list for the website and the Android app, in the family's own data. Only a parent changes it in the app.
- What a parent types is shown as plain text and checked for length and number. No real list goes into this repository, its tests or its pictures.

**Order:** the owner's yes to the sketch, then where the words are stored and the website's settings (lead), then the games on both.

**The owner's answers, 28 December**

- Each kid has an own list, and a list can be copied to another kid. A week has 10 to 15 words, without sentences.
- A new week moves the old words to *Past weeks*. Kids have a separate section to review them, and a parent can delete a past week.
- A round pays as the other learning games do: 25 coins, up to 20 rounds a day, all learning games together.
- It is on the website and in the Android app, with the same lists.
- There is a practice test with all words and no hints. The parent sees which words were missed, and what the kid wrote.

### W1. Home screen widgets

**Asked for by the owner on 28 December; it was in the plan from the start.** Status: built, being merged (#1019, #1022). Owner: the Claude team that builds the open tasks. Antigravity tries it on emulators afterwards.

**Three widgets, with the owner's answers of 28 December**

- *Kid:* the kid's hero, how many of today's quests are left, points, and brushing days in a row. A tap opens that kid's Quests. A **Brush** button opens the tooth brushing battle straight away, for that kid.
- *Fridge, for the kids' tablets, a separate one:* what the website's Fridge Display shows (`src/views/FridgeDisplayView.js`, `shared/fridgeSnapshot.js`): the chores and which are done, the calendar's next events, meals, the weather, and this week's family challenge. **Only for the kid whose tablet it is** (the owner's answer of 28 December): no brother's or sister's chores, name or points, and only calendar events that are for this kid or for everyone. Large sizes show more of it, small ones only the kid's chores and today. A tap opens Quests.
- *Parent:* the requests that wait, each with **Approve** and **Reject**, and **Approve all**. A button to **send the kids a message**. A tap elsewhere opens the Inbox. At 0 it says that nothing waits.

**Approving from the Home screen**

- Approve and Approve all ask for the parents' PIN each time, in a small window over the Home screen, also when the app itself is still unlocked. Without the right PIN nothing changes. Wrong tries count as they do in the app.
- **Reject never asks for the PIN** (the owner's answers of 28 December), for chores and for rewards. It first asks "Reject this?" in the small window, which names the kid and the thing and has only Close and Reject.
- **In the app** the same holds for the Inbox: Reject works without the PIN, also while the Parent Portal is locked. Once a parent has unlocked the Parent Portal, approving and rejecting there ask for nothing more, as now. Approving while it is locked asks for the PIN, as now.
- The server asks for an open parent session for `rejectTask` and `rejectReward` today, so this needs a small change in `functions-ledger/`, in a pull request of its own that the lead reviews. For these two actions only, a real account (`isRealAccount`) whose membership is a parent's may go without the session. A kid's device, an anonymous sign-in and a removed parent are still refused. Approving and everything else that pays keep the session. Test each of these. No change to `firestore.rules`.
- The window names what is approved: the kid, the thing, and the points. Approve all lists everything, takes one PIN, and covers only what was on that list, not a request that came in meanwhile.
- It uses the app's own `approve` and `reject`, so pay, limits and alerts to the kid stay as they are, and a second tap never pays twice. Without internet it says so and changes nothing.
- The message button opens a small window to pick all kids or one and to write, because a widget can't take typing. It sends as the app's own page does.

**How it should work**

- Built with Jetpack Glance (see the versions in [ANDROID_APP_PLAN.md](ANDROID_APP_PLAN.md), and check for a newer stable one), in a new module `android/widget`. The numbers come from the repositories that the app already has. The widget works nothing out by itself.
- It reads a small summary kept on the device. The app refreshes it when it syncs, when an alert arrives, and now and then in between. Without internet it keeps showing the last numbers and says when they were updated, and a new day never shows yesterday's quests as today's.
- **Fridge data:** `/api/fridge/snapshot` answers only on the family's own network, and that must stay so. Chores come from the app's own data. For the calendar, meals and weather, write a short proposal for the lead first: how a device that has joined the household can read them, with its sign-in checked and a rate limit.
- When a widget is added, it asks which kid it is for. A device that has joined as a kid's offers only the kid and fridge widgets. The parent widget needs a parent who is signed in.
- After signing out or leaving the household it shows no family data, only "Open Little Heroes".
- Home screen only, not the lock screen, because it shows children's names.
- Apart from Reject, a tapped widget never gets past the parents' PIN. It never gets past bedtime or the screen time. Brush follows the same rules as the battle in the app.
- It fits small and large sizes on the OnePlus 13, the Galaxy Tab A9+ and the Tab S10 Lite, in light and dark, with large text and TalkBack. Pictures are small and made to size, because widgets have a memory limit.
- Tests for the summary, a new day, signing out, each size, a wrong PIN, Reject without a PIN, Reject from a kid's device, two taps on Approve, and Approve all while a new request arrives.

**Order:** the sketch of all three, with the PIN window and the message window, after the phone and tablet layout fixes; the build now: **the owner said yes to all three on 28 December** (pictures in #1013). It must not hold up Spelling Words. Build the kid and parent widgets first, then the fridge.

### U1. App updates in the parent panel (#1028)

The parent updates the app from inside it. Approved on 28 December, pictures in [sketches/app-updates](sketches/app-updates/README.md). **Version 3 waits for it**, so that it is the last one from the website. A parent also gets an alert when a new version is ready, and it works on the kids' tablets behind the PIN.

### H1. Rewards for a habit goal (#1031)

Days in a row, decided by the owner on 28 December. The server counts, and its plan is checked. The kids' screens were approved on 29 December, pictures in [sketches/habit-goals](sketches/habit-goals/README.md).

### P1. Each day's screen minutes (#1030)

Kept from now on, so that Progress can show past days. Where they are stored is checked.

### R1. Talking with Rex (#1029)

Approved on 28 December, pictures in [sketches/rex-chat](sketches/rex-chat/README.md). Same server routes, safety checks and parent's rules as on the website. Owner: Antigravity, since 29 December.

### B1. A faster start (#1046)

A baseline profile, recorded on an emulator. Owner: Antigravity.

### V1. A parent's own villain picture (#1033)

Shown in the list where kids pick a villain and on the win screen, on the website and in the app.

### G1. AI studio and shop items, made for the Android app (#1034)

For version 4. Decided by the owner on 28 December: the studio makes everything from an idea or a kid's drawing, and the parent taps Publish to put it in the shop. Every item can be used and seen in use, all in the soft 3D toy look of the pets and villains. All old items are redrawn and many are added. First the research and samples, then stop for the owner's yes. The Claude team makes them.

### G2. Checking every digital item (#1035)

Antigravity's half of G1: a table of what works today, ways to automate the checking, and speed.

### G3. A themed series of new shop items every week (#1037)

Approved on 28 December, pictures in [sketches/weekly-items](sketches/weekly-items/README.md). After G1, for version 4. Saturday the parent picks a theme, Sunday the items are made, and only what the parent approves goes into the shop.

## To try on a real tablet

No automatic test covers these. Tick them off with the date.

- [ ] Finish a chore in airplane mode, close the app, turn the internet on: the parent's phone gets the request without the tablet being opened again.
- [ ] A story shows its painted pictures and is read by the chosen voice.
- [ ] The brushing song plays through the whole battle, and its volume slider works.
- [ ] The battle's camera sees brushing, and the battle doesn't stutter on the 4 GB tablet.
