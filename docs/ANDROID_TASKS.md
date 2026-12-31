# Android app: the rules, and what was built

**What is left to do, in which order, and who has taken it is on the [task board, #1047](https://github.com/recklesswarman/Little-Heroes-G/issues/1047).** Where this page and the board differ, the board is right. This page holds the rules for everyone and what is worth knowing about each part. The plan is in [ANDROID_APP_PLAN.md](ANDROID_APP_PLAN.md), and the background and the owner's decisions are in the handover, [#1057](https://github.com/recklesswarman/Little-Heroes-G/issues/1057).

## Rules for everyone

1. Before you start, run `git fetch --prune origin`, and read this page on `origin/main`, the task board (#1047) and the open pull requests. No task belongs to a team: take the first one that is free, in the board's order, and write "I take this" on its issue, or on #1047 if it has none.
2. Work only in the files of your own task. If another open task needs the same files, write the change you need in your pull request's description instead of making it.
3. One task is one branch and one pull request. Put the task's number in the title, for example `Task 6: weekly new items`. Open the pull request early: that is how others see that the task is taken.
4. Start from the newest `main`, and bring `main` in again before you ask for review. Never force-push or change somebody else's branch.
5. Look for an existing answer first. The app already has its own modules for data, sound, voice, pictures and design (`android/core/*`), and the server's rules are in `shared/ledger/`. Don't add a second one, or a new library, without asking. In shared files, such as `HouseholdKid.kt`, `KidRepositories.kt`, `FakeKidServices.kt`, `libs.versions.toml` and `ANDROID_APP_PLAN.md`, add your own lines, and don't move or reformat others'.
6. Run the checks in `AGENTS.md` for what you changed. For the app that is `cd android && ./gradlew test lintDebug assembleDebug assembleRelease`. A change in `shared/ledger/` also needs `node scripts/sync-ledger-core.mjs`, `npm run lint` and `npm test`.
7. Never put a key, password, `google-services.json`, family name or household code in this repository. It is public.
8. **Ask the owner first** before a new version, and before any change to prices, rewards, permissions, security rules, live settings or anything paid. Anything that writes to the live Firebase or Google Cloud project needs the owner's yes at that moment. New or changed screens need a sketch that the owner has approved.
    **Only the Claude team draws sketches and screen designs** (the owner's word), so that they stay alike. That includes changes to approved ones. Ask for a new or changed screen on your task's issue. Draw the phone at 360 x 792 dp.
9. Only the lead edits this page. Say in your pull request when a task is done, or what is in the way. **Only the lead merges**, one pull request at a time, after a review and with every check green.
10. **Two hours without a sign of work make a task free** (the owner's rule of 29 December). A commit, a pull request or a comment is a sign, so push often and leave a line when something takes longer. Whoever takes the task starts from the branch that is there, on a branch of its own. Waiting for the owner, a review, running checks or another task doesn't count.

## Trying the app on emulators

- Use a test household, never the family's own.
- A Galaxy Tab A9+ (1920 x 1200, 240 dpi, 4 GB, Android 16) as a kid, and a OnePlus 13 (1440 x 3168, 640 dpi, so 360 x 792 dp) as the parent, and as a kid too.
- Measure the battle's frame times with `adb shell dumpsys gfxinfo com.littleheroes.app.debug`.

## Version 4: still being built

The board has the state of each.

### G1. AI studio and shop items, made for the Android app (#1034)

Decided by the owner on 28 December: the studio makes everything from an idea or a kid's drawing, and the parent taps Publish to put it in the shop. Every item can be used and seen in use, all in the soft 3D toy look of the pets and villains. All old items are redrawn and many are added. All 120 new items are in the shop (#1088 was the last part). The studio's screens are boards 416 to 448 in [sketches/ai-studio](sketches/ai-studio/README.md). Build from [HANDOFF.md](sketches/ai-studio/HANDOFF.md), in the order of its section 10. The owner approved the price and bonus table (section 6) on 30 December.

### G2. Checking every digital item (#1035)

A table of what works, ways to automate the checking, and speed. The first table and the fast tests that every shop item has a real picture and a use (#1060) are done. The table is due again when the studio is in.

### G3. A themed series of new shop items every week (#1037)

Approved on 28 December, pictures in [sketches/weekly-items](sketches/weekly-items/README.md). After G1, for version 4. Saturday the parent picks a theme, Sunday the items are made, and only what the parent approves goes into the shop. Built: where things are kept is at the end of [ANDROID_APP_PLAN.md](ANDROID_APP_PLAN.md).

## Finished

### S2 to S4: what the parent pages still needed

- **S2. Things from the reward studio** (#1051, #1053): pictures and photos can be saved since App Check was switched off for file storage, with the owner's yes. A stranger is still refused.
- **S3. Chores the server refused** (#1059, #1065, #1068): a parent counts or removes them.
- **S4. Parent pages at the phone's size and on both tablets** (#1064, #1081, #1090).

### Setup

- **A1. Registration** (#955): the app's Firebase App ID, web client ID and signing fingerprint are in.
- **A2. Remote Config** (#954): `min_android_version_code` (below it the app only asks for an update) and `android_resting_areas` (kid areas closed while something in them is broken), read in `core/data/Switches.kt`. They are changed in the Firebase console. Nothing deploys `remote_config.json` by itself, because a deploy overwrites what was changed in the console. It was put live on 30 December with the owner's yes; to do that again (`npx firebase deploy --only remoteconfig`) needs a new yes.
- **A3. Push alerts** (#961): `android/core/push`.
- **A4. Signed release builds** (#962): `.github/workflows/android-release.yml`, in the protected environment `android-release`. A release needs the owner's yes. How to release is in #1057, section 4.

### Features

- **S1. Spelling Words** (#998, #1008, #1015, #1020, and on the website): one list per kid, 10 to 15 words, which can be copied to another kid. A new week moves the old words to *Past weeks*. A round pays as the other learning games do. The reminder comes on Mondays at 6 PM and is on from the start. [Sketches](sketches/spelling-words/README.md). No real list goes into this repository, its tests or its pictures.
- **W1. Home screen widgets** (#1019, #1022, #1077): kid, fridge and parent, in `android/widget`. The owner's decisions: Approve asks for the parents' PIN each time and Reject never does, also in the app's Inbox. The fridge widget shows only the kid whose tablet it is on. Widgets are for the Home screen only, not the lock screen, and never get past the PIN (apart from Reject), bedtime or screen time. `/api/fridge/snapshot` must keep answering only on the family's own network.
- **U1. App updates in the parent panel** (#1028, #1045): [sketches](sketches/app-updates/README.md). Version 3, released on 30 December, is the last one installed from the website. A parent gets an alert when a new version is ready, and updating works on the kids' tablets behind the PIN.
- **H1. Rewards for a habit goal**, days in a row (#1031, #1052): the server counts. [Sketches](sketches/habit-goals/README.md).
- **P1. Each day's screen minutes** (#1030, #1049): kept from then on, so that Progress can show past days.
- **R1. Talking with Rex** (#1029, #1075): the same server routes, safety checks and parent's rules as the website. [Sketches](sketches/rex-chat/README.md).
- **B1. A faster start** (#1046, #1105): a baseline profile, in `android/baselineprofile`. It reaches the phones with version 4.
- **V1. A parent's own villain picture** (#1033, #1040): in the list where kids pick a villain and on the win screen, on the website and in the app.

## To try on a real tablet

No automatic test covers these. Tick them off with the date. The board has the longer list of what only the family's own devices can show.

- [ ] Finish a chore in airplane mode, close the app, turn the internet on: the parent's phone gets the request without the tablet being opened again.
- [ ] A story shows its painted pictures and is read by the chosen voice.
- [ ] With "Show a song video" on (More → Brushing songs), the song plays through the whole battle and its volume slider works, both with "Small song video" off and on.
- [ ] With "Brush with the camera" picked, the battle sees brushing, and the battle doesn't stutter on the 4 GB tablet.
