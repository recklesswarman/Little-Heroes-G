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
| Lead | The website, server and rules; workflows; the brushing battle; Dino Workout; this page | `src/`, `server*`, `functions*/`, `shared/`, `cloudflare-worker/`, `*.rules`, `.github/`, `android/feature/brushing`, `android/feature/workout`, `android/core/sound` | Brushing battle, then the camera for it |
| Team 1 | The kids' frame and daily screens | `android/app`, `android/core/kid`, `android/feature/quests`, `android/feature/map`, `android/feature/profile`, `android/core/camera` | Extra quests, the pet's bonus on chores, then the map |
| Team 2 | Shop, pets, Hero HQ, and sending while the app is closed | `android/feature/shop`, `android/feature/pets`, `android/feature/herohq`, `android/core/pictures` | Cut-out pet pictures, then the outbox's background sending |
| Team 3 | Arcade and learning games | `android/feature/arcade`, `android/feature/learning` | Quizzes, Letter Sounds, Read-Along and Math Lab (#958) |
| Team 4 | Bedtime stories and the parent's side | `android/feature/stories`, `android/feature/settings`, `android/feature/inbox`, `android/feature/rewards`, `android/feature/security`, `android/feature/signin` | Tonight and saved stories (#957), making and reading a story, then the parent sections that are still missing |
| Antigravity | Registration, signing, push alerts, and trying the app on an emulator | Only the files that its tasks below name | A1 |

Shared files, such as `HouseholdKid.kt`, `KidRepositories.kt`, `FakeKidServices.kt`, `libs.versions.toml` and `ANDROID_APP_PLAN.md`: add your own lines, and don't move or reformat others'.

## Antigravity's tasks

Do them in this order. Don't merge: the lead checks each pull request first. Anything that writes to the live Firebase or Google Cloud project needs the owner's yes at that moment.

### A1. Finish the registration (#955)

- Bring in `main`, then run `node scripts/sync-ledger-core.mjs` and commit the changed `functions-ledger/src/core/androidApp.js`. Its missing copy is why `root-tests` fails.
- Fill in `google_server_client_id` in `android/feature/signin/src/main/res/values/config.xml` with the project's **web** client ID. It is public. The client secret is not: leave that out.
- Say in the pull request how the fingerprint was read (from which signing key, by which command), and that it isn't a debug key. Never show the key or its password.
- Done when `npm test` and the Android checks pass.

### A2. Remote Config (#954): on hold

Don't work on it further. The oldest supported version already comes from the server (`/api/android/config`), the kids' side is already on in the app, and nothing reads the other switches. The owner decides whether it is closed. Don't change the live Remote Config template meanwhile.

### A3. Push alerts in the app

- The server side exists: `registerPush` and `unregisterPush` in `functions-ledger/src/push.ts`. Read it first and don't change it. It uses Firebase installation IDs, not the older tokens.
- Build a new module `android/core/push`: register after joining a household or signing in, unregister on sign-out, ask for the notification permission at a sensible moment, make the notification channels, show an alert, and open the right page when it is tapped.
- Don't add Firebase Analytics, and don't collect anything else about a child.
- Hook it into `android/app` with as few lines as possible; Team 1 owns that module and is told of it.
- Done when automatic tests cover it, and an alert arrives on an emulator with Google Play.

### A4. Signed release builds

- Write a proposal first, in the pull request's description: a workflow that runs only from `main`, in a protected GitHub environment named `android-release`, and signs with the key from that environment's secrets. The owner adds the secrets; no agent sees them.
- Then the workflow and the signing lines in `android/app/build.gradle.kts`. Without the secrets, a build must still work unsigned, as now.

### A5. Try the app on an emulator

No Claude team can do this. Use a test household, never the family's own.

- Two emulators: a Galaxy Tab A9+ (1340 x 800, 4 GB, Android 16) as a kid and a OnePlus 13 sized phone as the parent.
- Go through joining, choosing a kid, quests, the brushing battle (does the song play, is there sound, does it stutter?), Dino Workout, the shop, pets, Hero HQ, the arcade, and approving from the parent's phone.
- Report each problem as one GitHub issue: what you did, what you saw, what you expected, a screenshot and the `logcat` lines. Give it the owner from the table above. Fix nothing in others' areas.
- Measure the battle's frame times with `adb shell dumpsys gfxinfo com.littleheroes.app.debug`.
- Do it again after each larger merge.
