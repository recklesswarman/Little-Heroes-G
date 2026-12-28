# Android app: who builds what

Several agents build the Android app at the same time: a lead, four Claude teams and Antigravity. This page says who owns which part, so that nobody builds the same thing twice. The plan itself is in [ANDROID_APP_PLAN.md](ANDROID_APP_PLAN.md).

## Rules for everyone

1. Before you start, run `git fetch --prune origin`, read this page on `origin/main`, and look at the open pull requests. If your task isn't on this page, or somebody else owns it, stop and ask the owner of the app.
2. Work only in the files of your own task. If you need a change in somebody else's area, write it in your pull request's description instead of making it.
3. One task is one branch and one pull request. Put the task's number in the title, for example `A3: Android push alerts`. Open the pull request early: that is how others see that the task is taken.
4. Start from the newest `main`, and bring `main` in again before you ask for review. Never force-push or change somebody else's branch.
5. Look for an existing answer first. The app already has its own modules for data, sound, voice, pictures and design (`android/core/*`), and the server's rules are in `shared/ledger/`. Don't add a second one, or a new library, without asking.
6. Run the checks in `AGENTS.md` for what you changed. For the app that is `cd android && ./gradlew test lintDebug assembleDebug assembleRelease`. A change in `shared/ledger/` also needs `node scripts/sync-ledger-core.mjs`, `npm run lint` and `npm test`.
7. Never put a key, password, `google-services.json`, family name or household code in this repository. It is public.
8. Prices, rewards, permissions, security rules and anything that changes live data go to the lead before they are built. New screens need a sketch that the owner has approved.
9. Only the lead edits this page. Say in your pull request when a task is done, or what is in the way.

## Who owns what

| Owner | Area | Files | Now |
|---|---|---|---|
| Lead | The website, server and rules; workflows; the brushing battle; Dino Workout; this page | `src/`, `server*`, `functions*/`, `shared/`, `cloudflare-worker/`, `*.rules`, `.github/`, `android/feature/brushing`, `android/feature/workout`, `android/core/sound` | Joining finished work, Remote Config, the sketches |
| Team 1 | The kids' frame and daily screens | `android/app`, `android/core/kid`, `android/feature/quests`, `android/feature/map`, `android/feature/profile`, `android/core/camera` | The parent's Rex page (`android/feature/rex`), then small gaps in the profile |
| Team 2 | Shop, pets, Hero HQ, and sending while the app is closed | `android/feature/shop`, `android/feature/pets`, `android/feature/herohq`, `android/core/pictures`, the camera of the brushing battle, `android/feature/meals`, the parent pages Reward studio and Things you made, and `HouseholdFields.kt`: read fields of the household document only through its `watchHousehold` | The parent pages Reward studio and Things you made, then the kids' gift boxes |
| Team 3 | Arcade and learning games | `android/feature/arcade`, `android/feature/learning`, `android/feature/screentime`, `android/feature/insights` | How they're doing: Progress, Learning skills, Activity, Sunday report, Coaching and Ask |
| Team 4 | Bedtime stories and the parent's side | `android/feature/stories`, `android/feature/settings`, `android/feature/inbox`, `android/feature/rewards`, `android/feature/security`, `android/feature/signin` | The parent pages Tasks and routines, and the links to every page from More |
| Antigravity | Registration, signing, push alerts, and trying the app on an emulator | Only the files that its tasks below name | A1 waits for the owner's key backup; then A4 and A3 are merged by the lead |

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

- Two emulators: a Galaxy Tab A9+ (1920 x 1200, 240 dpi, 4 GB, Android 16) as a kid and a OnePlus 13 sized phone as the parent.
- Go through joining, choosing a kid, quests, the brushing battle (does the song play, is there sound, does it stutter?), Dino Workout, the shop, pets, Hero HQ, the arcade, and approving from the parent's phone.
- Report each problem as one GitHub issue: what you did, what you saw, what you expected, a screenshot and the `logcat` lines. Give it the owner from the table above. Fix nothing in others' areas.
- Measure the battle's frame times with `adb shell dumpsys gfxinfo com.littleheroes.app.debug`.
- Do it again after each larger merge.

## New features

### S1. Spelling Words

**Asked for by the owner on 28 December.** Status: sketched (boards 355 to 389, and Spelling Words on the map's Learn tab and under More), waiting for the owner's yes. Nobody builds it before that.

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

## To try on a real tablet

No automatic test covers these. Tick them off with the date.

- [ ] Finish a chore in airplane mode, close the app, turn the internet on: the parent's phone gets the request without the tablet being opened again.
- [ ] A story shows its painted pictures and is read by the chosen voice.
- [ ] The brushing song plays through the whole battle, and its volume slider works.
- [ ] The battle's camera sees brushing, and the battle doesn't stutter on the 4 GB tablet.
