# Little Heroes for Android: build plan

Status: planning is done and milestone 0 has started (section 8). Written 2026-12-25 against `main` at `c4b97a7`.

## 1. Goal and decisions

While the Android app is being built, the family can use the web app, the Android app, or both at once. Once everything works natively, the family moves to Android (section 5). Both use the same accounts, household, wallet and server. A chore finished on an Android tablet appears on a parent's web page, and the reverse.

| Question | Decision | What it means for the build |
|---|---|---|
| App type | Fully native Kotlin | Every kid and parent screen is rebuilt in Jetpack Compose. No web pages inside the app, with one exception (PhET simulations, section 6). |
| Distribution | The family only, not Google Play | Private installs first. The owner decided on 30 December that the app does not go on Google Play. |
| Users | Kids and parents, by role | One app that opens in kid mode or parent mode. Parent mode is designed for a phone first. |
| Installing | Private link first | Kids' tablets use supervised Family Link accounts, so a parent allows the install (section 9). |
| Early features | Push, offline, widgets, kid tablet mode | All four ship in the first two releases. |
| Devices | OnePlus 13 (parent), Galaxy Tab A9+ and Galaxy Tab S10 Lite (kids) | All run Android 16, and the phone is moving to Android 17. The A9+ (4 GB of memory) is the slower tablet, so it sets the speed target for games. Amazon Fire is out of scope. |
| Wallet | Household already on the server-run wallet | The app supports only `ledgerMode: 'authoritative'`. The old sync rules are never ported. |
| Look | Same style, tuned for Android | Same colors, characters and names; layouts redesigned for touch, phones and tablets. |
| App identity | "Little Heroes", `com.littleheroes.app` | The ID is permanent once published. |
| After the daily basics | Parent Portal before games | Milestone 4 is the Parent Portal. Its three main jobs are approvals, rewards and shop, and security and access. |
| Parent alerts | Approval requests and kids' replies | No other alert goes to the parent's phone (section 7). |
| Kids' alerts | Approved or rejected quests, new shop items, messages from the parent | The parent can message all kids or one kid, and kids can answer (section 7). |
| Bedtime | One setting for every kid, every night, 9 PM to 7 AM | It locks games on the kids' tablets and holds alerts on every device (section 7). |
| End state | Everyone uses the Android app | Building each feature twice is temporary (section 5). |
| Tablet lock | No screen pinning | The kids' tablets already have Family Link, which controls their apps and time. |

**The cost of fully native:** until the family has moved to Android, each new feature has to be built twice, once per app. Section 5 reduces this by sharing data and test cases, but it does not remove it.

## 2. How the pieces fit

```
 Web app (existing)                 Android app (new, Kotlin)
        \                                  /
         \                                /
          v                              v
   Firebase Auth      same accounts, same household membership
   Firestore          live household data (read), non-wallet edits
   ledger Function    every coin, point, XP, purchase and approval
   Firebase Storage   chore photos, avatars, story audio
   App Hosting /api   Rex, stories, pictures, voice, calendar, tablet internet
          |
          +--> NEW: push sender --> Firebase Cloud Messaging --> Android
          +--> existing ntfy alerts keep working
```

The backend is already separate from the web screens, so the Android app is a second client, not a new system. It never holds a server secret and never writes a balance.

## 3. What must change on the server first

These came out of reading the current code. Each is backward compatible: the web app keeps working unchanged.

| # | Change | Why |
|---|---|---|
| S1 | Confirm the household's `domainSyncMode` is `subcollections` | Otherwise chores, habits and logs sit as whole lists inside one household document, and two apps editing them can overwrite each other. If it is not set, run `scripts/ledger/split_domains.mjs` (dry run, then apply) first. The wallet switch and this split are separate switches. |
| S2 | Let `recordActivity` accept when the chore was actually done | The server stamps the day when the call *arrives* (`functions-ledger/src/handler.ts`). A chore done offline at 8 pm and sent at 7 am counts as the next day, and for once-a-day habits it uses up that day's claim. Add an optional `occurredAt`, accepted only within a short past window and never in the future; the day comes from it. |
| S3 | Push notifications: token storage and sender | There is no Firebase Cloud Messaging today; alerts go through the Pi's ntfy. Add `registerPush` and `unregisterPush` ledger actions, by Firebase installation ID (Google has deprecated the older tokens). The ledger queues an alert in the same step as the change it is about, and a Function sends it: new requests to parents, approvals and rejections to the kid. New shop items and parent messages (S9) use the same sender. It checks the household's bedtime (S8) before sending. Devices live in a server-only path. One that has left the household gets nothing and is deleted at the next alert. Alerts carry no names; the app writes the words. |
| S4 | Passkeys: accept the Android app's origin | `getRpParams` in `functions-ledger/src/passkeys.ts` only accepts `https:` origins that match the site. Android sends `android:apk-key-hash:...`. Allow only our own signing keys, for the existing site ID, so a parent's web passkey also works in the app. |
| S5 | Serve `/.well-known/assetlinks.json` | Needed for S4 and for links that open the app. It needs an explicit route in `server.js`, because Express static serving skips dot-folders by default and the fallback would return the web page instead. |
| S6 | Register the Android app in the Firebase project | Creates its Google sign-in client. Signing key fingerprints are added for debug, release and Play. |
| S7 | A minimum supported app version | A phone can run an old build for months; the web always updates. The app checks a small public config value and asks for an update when its version is too old. |
| S8 | One household bedtime with a start and an end | The household has one start and end (`ledger_config/household`, 9 PM to 7 AM until a parent changes it). The Android app, the web app's games, the push sender and the Pi filter's off time use it. Still separate: a morning time per tablet for the Pi filter, and Rex's own bedtime hour. |
| S9 | Messages from the parent to kids | Nothing like this exists today. Add a `sendKidMessage` ledger action that needs a parent session and takes one kid or all kids and up to 200 characters. Messages are saved per kid, can be read only by the household, and are removed after 30 days. Add a `replyToMessage` action for the kid's session: one emoji from a short fixed list, one per message, on the kid's own messages only. The push sender (S3) alerts the parent. |

Rules for the Android app when it writes to Firestore:

- **Money and items:** never directly. Always the `ledger` Function.
- **Chores, habits, logs, stories:** one document per item, keeping the web's `_sortIndex` and `_domainUpdatedAt` fields (`shared/domainSync.js`).
- **Kid profile:** `heroes/{heroId}` with per-field stamps, following `src/utils/heroProfileMerge.js`.
- **Household document:** named fields only, from a short allowlist. The app never writes a whole `stateSnapshot`, and it must keep fields it doesn't recognize.

## 4. Android architecture

**Location:** `android/` in this repo, so a contract change and both clients' tests land in one pull request.

| Area | Choice | Latest stable seen 2026-12-25 |
|---|---|---|
| UI | Jetpack Compose, Material 3 with our own theme | Compose BOM 2026.12.00 |
| Build | Android Gradle Plugin, version catalog | 9.5.3 |
| Android versions | minimum 31 (Android 12); target 37 (Android 17); compile 37.1, which this Compose version needs | Play requires target 36 since 2026-08-31 |
| Navigation | Navigation 3, routes taken from `routeManifest.js` | 1.2.2 |
| Backend | Firebase Auth, Firestore, Functions, Storage, Messaging | Firebase BOM 35.3.0 |
| Server API | Ktor client | 3.6.3 |
| Local data | Firestore's offline cache, plus Room for the outbox | Room 2.8.5 |
| Background work | WorkManager | 2.12.0 |
| Widgets | Glance | 1.2.0 |
| Sign-in | Credential Manager (Google and passkeys) | 1.6.0 |
| Camera | CameraX | 1.7.0 |
| 3D | SceneView on Filament | 4.82.1 |

Pictures use Coil. Lottie and chart library versions get pinned when a screen first needs them. There is no dependency injection library: the app has few shared objects, so `createHeroServices` makes them once in `HeroApplication`, and tests replace them with a made-up family (`core/testing`).

The family needs only Android 16 and 17. The minimum stays at Android 12 so a later Play launch reaches more devices; it is also the first version with Android's on-device speech recognizer. Every release is tested on Android 16 and 17. Targeting 17 means tablet screens must work in any orientation and window size, so layouts adapt instead of locking rotation.

**Rules that come with targeting Android 17** (from Google's `android/skills` guides)

| Rule | What we do |
|---|---|
| Reaching devices on the home network needs a permission prompt | Avoid it. The app calls only the App Hosting server, which already relays to the Pi, and never the Pi's local address. |
| Background audio needs a foreground service that the user started | Bedtime stories play through a media service started from the Play button. |
| Tablets ignore orientation locks, with no opt-out | Every screen, games included, adapts to its window. Screenshot tests cover several sizes. |
| Widget pictures have a memory limit, and going over it throws an error | Widgets use icons and small, pre-sized hero pictures, with a text-only fallback. |

**Permissions.** The app asks for each one the first time it is needed, never at start-up.

| Permission | Asked when | If the answer is no |
|---|---|---|
| Notifications | Right after sign-in on a device, with a sentence on what the alerts are | The app works, without alerts |
| Camera | The first photo proof, or the first Magic Mirror battle | Pick a photo instead; battles use Hero Shield |
| Microphone | The first Magic Mirror battle | Battles run on the camera alone |

- After a second no, Android stops showing the question. The app then offers a button to Android's settings and doesn't ask again. On kids' tablets, Family Link may leave that choice to the parent.
- A permission can be taken away at any time, so the app checks before every use and remembers nothing.
- Existing photos come through Android's photo picker, which needs no permission. The app never asks for location, contacts or file access.
- Only the main screen can be opened by other apps. A test lists every permission and every screen or service open to other apps, so a library can't add one unnoticed.

**Camera.** One shared CameraX module serves both uses:

- *Photo proof:* back camera, photo only, no sound. The file stays in the app's private storage until it is uploaded, then it is deleted.
- *Magic Mirror:* front camera, preview plus small frames to measure movement, as on the web (64 by 48 pixels). No frame is saved or sent, and no face recognition is used. If the tablet gets hot, it measures fewer frames before the picture slows down.

**Modules**

```
android/
  app/                 entry point, role routing, navigation
  core/model           data types, no Android code
  core/contract        shared data and fixtures from section 5
  core/data            Firestore, ledger client, outbox, server API
  core/design          theme, buttons, cards, sounds, haptics
  core/scene           3D models, canvas characters, game loop
  feature/...          one module per screen group
  widget/              home screen widgets
```

Screens observe repositories; repositories combine the live server data with the pending outbox. Screens never touch Firebase directly.

**Sign-in and roles**

- *Parent:* Google or email, then `joinHousehold`. Approvals and settings also need the server's 20-minute parent session, unlocked by PIN or passkey.
- *Kid tablet:* the household code plus an anonymous account, the same as the web, then `joinHousehold` on every start.
- The app opens in the last role used on that device. Changing from kid to parent always asks for the PIN or passkey.

**Offline**

- Lists, balances and today's plan come from the local cache.
- Finished chores go into a Room outbox with their request ID and time, show as "waiting to send", and are sent in order per kid. IDs match the web's rules in `shared/ledger/ids.js`, so a retry never pays twice.
- The web discards queued calls after 24 hours. The app will not drop them silently: anything too old for the server appears to a parent as "couldn't be saved".
- Purchases, reward requests and parent approvals need a connection, since the server must check the balance or the parent session.
- A pending reward is shown as pending. The app does not present a guessed balance as final.

## 5. Keeping two apps in step

This is the main long-term risk, so it gets its own tooling, all in CI:

1. **Exported data.** `scripts/android/export-contract.mjs` turns the web's data files (pets, gear, rewards, bosses, map stops, math facts, routines, settings schema) into JSON each time Android builds. Nothing is copied into the repo, so there is one place to edit.
2. **Golden test cases.** Node runs the shared rules (IDs, level curves, domain sync, profile merge, personalization) over sample inputs and saves the results. Kotlin tests must match them exactly. A rule changed on one side fails CI.
3. **Shared colors and spacing.** Generated from `src/styles/theme.css`.
4. **Two-client tests.** Against the Firebase emulators: web finishes a chore, Android approves it, and the reverse, checking the same final wallet.
5. **Feature list.** One table showing which app has which feature, updated in each feature's pull request.

**Moving to Android.** Once milestone 8 is done and the family has used only Android for two weeks without needing the web, the web app gets fixes but no new features. Turning it off is a separate decision. These parts stay either way: the server and `/api` routes, the Fridge Display, and the parent download page.

## 6. Screens

The web has 16 screens. Fifteen are rebuilt; the Fridge Display stays web-only because it is for the Pi's kiosk.

| Screen | Android approach | Difficulty |
|---|---|---|
| Daily Quests | Compose | Medium |
| World Map | "Today's Path" in Compose; island as a drawn canvas | High |
| Shop and rewards | Compose | Medium |
| Profile, Hero HQ | Compose, 3D furniture models | Medium |
| Pet Sanctuary | Canvas-drawn pets with face and lip movement, 3D models | High |
| Brushing Battle | Canvas arena; camera and microphone analysis on the device | Highest |
| Dino Workout, Dance Party | Canvas characters driven by the ported motion math | High |
| Arcade (4 games) | One small native game loop, four games | High |
| Letter Sounds, Math Lab | Compose | Medium |
| Story Library, Bedtime Story | Compose, background audio | Medium |
| Rex companion | Overlay on kid screens; Android speech and the Pi voice | High |
| Parent Portal | Four tabs: Inbox, Rewards, Security, More. More holds every other section | High (8,567 lines on the web today) |
| Parent Studio | Compose, parents only | High |

**Sketches:** all 409 approved screens are in [sketches/README.md](sketches/README.md), with how to open them. The owner has the original.
- *Parent Portal:* approved. New compared with the web: Undo after approving or rejecting, a Send a message page, one alerts and bedtime page, and Approve on the lock screen behind a fingerprint. For Undo, the app waits a few seconds before sending the decision, so nothing has to be reversed in the wallet.
- *Kids' daily screen:* approved. Habits and chores share one Today list instead of two tabs, and Spark quests move to an Extra quests tab. Each quest has a large picture that reads itself aloud. The parent's latest message shows beside Rex, with a few emojis to answer it.
- *Brushing battle:* approved. Same rules as the web: the length the parent picked (2 minutes by default), five parts (top right, top left, bottom right, bottom left, tongue), Magic Mirror with the camera or Hero Shield without it, coins right away and gold points after approval. The screen is simpler: a large timer, a picture of the mouth that shows where to brush, one Bubble blast button to attack, and Shield kept beside it. Deflect is gone: brushing blocks attacks, so kids never need a free hand. (The sketch still shows Bubble blast alone.)

Details that shape the work:

- Most web "3D" characters are drawn with 2D canvas math, not 3D files. They port to Compose's canvas function by function, with no artwork to recreate.
- The 47 real 3D models can be reused. They store textures as WebP through a glTF extension, so milestone 0 tests them in Filament and converts them at build time if needed.
- Spline scenes have no native plan. Android uses the models or canvas version instead.
- Brushing analysis runs on the tablet: camera and microphone data never leave it. The web also takes voice commands in the battle through the browser's speech recognition, which can send audio to the browser maker. Android uses on-device speech recognition only, and turns voice commands off on a tablet that doesn't support it.
- PhET math simulations are web pages by nature, so they open in a locked-down web view: only the four simulations listed in `shared/phetSims.js` load, from the server's copies when it has them or from `phet.colorado.edu`, as on the web. Every other address is blocked, and the view has no camera, microphone, file or sign-in access.

## 7. The four early features

**Push notifications.** Alert text contains no photos or chat with Rex.
- *Parent's phone:* new approval requests, and a kid's reply to a message. Names are hidden on the lock screen unless the parent allows them. Approve on the alert first asks for the phone's fingerprint and then a valid parent session, so nobody can approve from a locked phone.
- *Kids' tablets:* a quest or reward was approved, something new is in the shop, or the parent sent a message. Each kid gets only their own approvals and the shop items meant for them. Several new shop items added close together make one alert. A rejected quest sends a kind alert, such as "One more try: Make the bed needs another look".

**Messages from the parent.** The Inbox has a Message button. The parent picks all kids or one kid, then types or taps a ready-made line. The message arrives as an alert and also shows on the kid's daily screen, where a tap reads it aloud. Kids answer with one of a few emojis: heart, thumbs up, smile, laugh, party and hug. The answer shows on the parent's message page and alerts the parent's phone, or waits until morning during bedtime.

**Bedtime.** One household setting (S8), 9 PM to 7 AM to start with, changeable by the parent. During bedtime games are locked on the kids' tablets and alerts wait on every device. On the web today the curfew locks only the arcade games; quests, brushing and bedtime stories stay open, and Android does the same. At 7 AM the parent gets one alert with the total waiting, and kids get what was held. The Pi's ntfy alerts don't follow this setting, so the parent turns ntfy off on the phone once push is proven. Until then both can arrive.

**Offline.** Section 4.

**Widgets.** *Kid:* today's quests left, points and streak. *Parent:* number of approvals waiting. They read a small local summary, refreshed when the app syncs, a push arrives, or periodically. Android limits background refresh, so a widget can lag by some minutes; each shows when it was last updated.

**Kid tablet mode.** The app opens straight into the kid's own screen, and parent areas need the parent's PIN or fingerprint. That part is always on.

Screen pinning is left out: Family Link already controls which apps the kids have and for how long.

## 8. Milestones

Each ends in something installable. Times are Claude's rough working time, including builds and tests. They leave out your reviews, account setup and testing on real devices, which will set the actual calendar.

| # | Milestone | Done when | Est. |
|---|---|---|---|
| 0 | **Prove the risky parts.** S1 to S9, project setup, CI, contract tooling. Trials: 3D models, a battle scene, passkey, push | Each trial works on the OnePlus 13 and the Galaxy Tab A9+, or the plan is changed | 2-3 h |
| 1 | **Foundation.** Sign-in, join, roles, theme, live data, outbox | A tablet joins the household and shows live quests and balances; airplane-mode test passes | 1.5-2 h |
| 2 | **Daily loop + push: first family release.** Quests, photo proof, approvals, reward requests, alerts, parent messages | A kid's chore on Android is approved from a phone and shows on the web, and the reverse | 2-3 h |
| 3 | **Widgets, shared bedtime: second release** | One week of family use with no lost or double-paid chore | 1-1.5 h |
| 4 | **Parent Portal** | Inbox, rewards and shop, and security come first; then every other section is managed from the phone | 1.5-2 h |
| 5 | **Pets, profile, HQ, full shop** | Everything bought on the web appears and works on Android | 2-3 h |
| 6 | **Brushing Battle, workout, dance, arcade** | Smooth play on the kids' tablets; brushing detection compared with the web | 3-4 h |
| 7 | **Map, learning, stories, Rex** | A full bedtime routine works start to finish on Android; PhET opens in its locked web view | 2-3 h |
| 8 | **Parent Studio** | Parents no longer need the web for anything on the feature list | 0.5-1 h |
| 9 | ~~Google Play readiness~~ Dropped by the owner on 30 December: the app is only for the family | Section 9 complete, closed test passed | 1-2 h |

Total: roughly 17 to 25 hours of Claude's working time.

Until a feature is built, Android hides it. Kids can keep using the web app beside it throughout, because both share the same data.

**Milestone 0 progress**

- Done: the `android/` project, an automatic Android check on every pull request that affects it, web data and colors read at build time, and Kotlin copies of the wallet ID and level rules checked against the web's own results.
- Done on the server: chores keep the day they were done (S2, up to 72 hours late), the household bedtime is saved (`setBedtime`, first half of S8), parent messages with emoji answers (S9), the alert queue and sender (S3, not yet tried on a real device), app links and passkeys (S4 and S5, off until the signing key's fingerprint is added to `shared/ledger/androidApp.js`), and the oldest supported version (S7, Remote Config `min_android_version_code`).
- Next: the web app reading the shared bedtime (rest of S8), then the trials on real devices.

**Milestone 4 progress**

The Parent Portal is being built before milestones 1 to 3, together with the parts of milestone 1 it needs (parent sign-in, joining, live data).

- Done: sign-in, joining a household, unlocking by PIN or fingerprint, the Inbox, Rewards and Security tabs, and under More the Learning level, Brushing songs and Story controls pages. The More tab links to the web for every other section. Checked with automatic tests only.
- How the lock works: lists stay visible, and only actions ask for the PIN. The app always starts locked, locks again after 10 minutes without a touch, and waits 1, 5 and then 15 minutes after the fifth, sixth and later wrong PINs. The server doesn't limit wrong PINs for a signed-in parent account, so that wait is only in the app.
- Before the kids' screens ship: going from a kid's screen to the parent's must ask for the PIN, and reward assignment and gear bonuses need a server action that requires a parent session (today any member of the household may write them, as on the web).
- Waiting for the owner: the Firebase registration (S6) and the signing key. Google sign-in and fingerprint unlock need them. `scripts/android/create-signing-key.sh` does both from Google Cloud Shell, also on a phone.
- Next: a first try on the parent's phone, push alerts in the app, then the sections still under More.

**Milestone 7 progress**

- Done: the map's Today page. The island is the approved drawing, today's quests are its stops in the web's order of the day, and they can be done in any order. More than eight stops go on a second page.
- Done: Explore. The web's secrets, with the ones of each season, the parent's chests and landmarks, and three toys, on the same flat island. Finding something pays once, at the server's price, and its gold points wait for a parent. The kid can change the season, and a hummed lullaby makes it night. Chests open by the web's own streak.
- Done: the kid's profile. Name, level, brushing days, pet, looks, and who is playing, without a PIN for switching kids. A new picture can be a photo from the front camera or the tablet, one of the web's nine pictures, or a drawn face in one of the web's five styles. The faces are the very ones the web draws; `scripts/android/export-faces.mjs` writes their parts, because the Android build runs without npm packages.
- Done: Learn. The learning games come in the web's own order, with the one that helps most first, checked against the web's function. Each says what to work on next, with its stars and how much the kid knows. Math Lab, Letter Sounds and picture books are there for practice.

**Milestone 1 progress**

- Done: joining a kids' tablet with the household code, choosing who plays, the wide and tall frame with the main navigation, the parent's PIN on the way to the parent's side, live points and coins, play time and bedtime for games, and the outbox. Checked with automatic tests only. `android/README.md` says how an area is filled; until then it shows "Not here yet".
- The outbox is one small file that is replaced as a whole, not a Room database: it holds a short list and needs no queries. It sends while the app is open. When something still waits, WorkManager sends it once there is internet, also with the app closed or after a restart; both use the same outbox, so nothing goes twice. Checked with automatic tests only. Still to do is the page where a parent sees chores the server refused.

**Milestone 2 progress**

- Done: the kids' daily screen. Habits and chores are one Today list with a picture for each, finishing one works without a connection, a parent's yes or "one more try" shows at the top until the kid has seen it, the parent's latest message takes one of six emoji answers, and the brushing streak shows as seven boxes. Checked with automatic tests only.
- Done: photo proof (`:core:camera`, which the Magic Mirror can use too). Every quest but brushing takes a photo from the camera or from the tablet's pictures. It is made smaller, kept only in memory, uploaded to the household's folder, and checked by the web's own function as advice for the parent. When the check can't run, the parent is told so. A photo needs a connection; without one the kid can finish the quest without it. The camera itself is still to be tried on a real tablet.
- Done: the Extra quests tab, with three ideas from the web's own function, or from the app's copy of the web's list when that can't be reached; both keep to the parent's blocked topics. A finished chore gets the coins and XP that the pet's clothes and a parent-made pet add, within the server's limit, and brings pets on a trip home sooner.
- Still to do: alerts while the app is closed.

**Kid stories progress**

Bedtime stories and picture books are built in `:feature:stories`. The area stays closed until all of it works.

- Done: picture books. The list, filters and shelf follow the web's rules, and blocked topics hide the same books. A book opens in a web view that can't leave it: other pages, other apps, advertisers and trackers are blocked, and StoryWeaver's menus are hidden. Checked with automatic tests only.
- Done: the server action `logStorySafety`, so a kid's tablet can add to the parent's safety log.
- Done: the three steps to bed (teeth, pajamas, tonight's story), the lullaby, and the shelf of saved stories. Checked with automatic tests only.
- Done: making a story, hearing it page by page and finishing it. The family's server writes and checks every chapter with the parent's own story settings, the story goes on the shelf after each page, and what the filters did goes to the parent's safety log. Pages turn by themselves unless the kid or the family's timer setting says no. Checked with automatic tests only.
- Different from the web on purpose: without the internet no new story is made (the web writes a simpler one itself), and the lullaby is hummed, because the app has no bells or chimes.
- Done: tapping a word shows a short meaning and how to sound it out. Unlike on the web, the names of the kid and the pet are never looked up.
- Done: two painted pictures for each chapter, through the family's own server. The words never wait for them, and the drawn place stays until they come. The app keeps them small enough to be saved with the story.
- Done: one picture of the kid and the pet that every painting follows, the server's check of each painting with one more try, and the offer to draw the kid again when that picture came out wrong. The kid wears the outfit of their avatar. As on the web, new hero gear doesn't change it.
- Next: a try on a real tablet with real paintings and voices. Then the area opens.

**Milestone 6 progress**

- Done: the brushing battle (`:feature:brushing`). The engine is the web's, checked step by step against `src/battle` by `BattleParityTest`; the pictures and voices are copied into the app, so it plays without a connection. It has the song video before and during the battle, Brush together, flossing first, golden villains, all options, and prizes that are kept and sent later when the tablet is offline. The villain is bent anew in every frame, so its layers are written down for the graphics chip (`MovingLayer`) and are only drawn in memory where there is no chip, as in tests. Checked with automatic tests only: nobody has heard its sound or measured its speed on a tablet.
- Done: the camera in the brushing battle. A kid can pick "Brush with the camera", and only then the tablet asks for it. The teeth stop shooting for a few seconds when the camera sees no brushing, with the web's own numbers and the parent's sensitivity setting. The kid never sees the picture, and the tiny frames (64 by 48) stay in memory and are never saved or sent. It can be turned off or to the other side in Options, and the battle works the same without it. The microphone isn't used yet. Checked with made-up frames only; a real camera on a real tablet is still to be tried.
- Different from the web for now: no camera, so the battle goes along with the clock. It comes with `:core:camera`. The kid's interests aren't mentioned before the battle, and battle music from the shop isn't played.
- YouTube's player runs in a web view that can't be touched or leave its page.

**Milestone 5 progress**

The kids' shop, pets and Hero HQ are being built in their own modules.

- Done: the shop (`:feature:shop`). Family treats ask a parent and set the points aside; digital items are bought right away at the price in the server's catalog. Snacks can be bought again. An item's bonus, group and use follow the web's rules. Checked with automatic tests only.
- Different from the web on purpose: buying something doesn't put it on by itself, and hero gear isn't also put on the pet. The kid presses a button for that.
- The web's own pictures are copied into the app at build time (`:core:pictures`), so they show without a connection. Add a folder in its `build.gradle.kts` when a screen needs more.
- Done: pets (`:feature:pets`): care, dress up, trips, moves and all pets. The page shows what the server really pays for a trip, which can be less than the web's preview: the extra is capped, and a pet's own XP doesn't grow with a longer trip. Checked with automatic tests only.
- Pets, on purpose different from the web: needs go down from what the kid last saw, so a bath doesn't also feed the pet. A kid whose pet places are full is told to make room first, because the server refuses the pet otherwise.
- The Moves tab starts Dino Workout with the move and the length the kid picked, and the kid comes back to it.
- Finishing a chore should call `kidPets.hurryTrips(heroId)`, which brings pets home 15 minutes sooner, as on the web.
- Done: Hero HQ (`:feature:herohq`): the room, decorating, the trophy room and battle gear. Furniture won by a goal is taken with a tap. Resting on furniture gives XP until the server's daily limit. The pets are cut out of their pictures (`core/pictures/src/main/assets/cutouts`), so they stand in the room. A new pet on the web needs a cut-out with the same file name. A pet that parents made has none and keeps a round frame. Checked with automatic tests only.
- Done: the shop, pets and Hero HQ are in the kids' frame. Hero HQ hides its battle buttons until the brushing battle is ready.
- The website keeps most of what it saves for the family inside `stateSnapshot` of the household document, not at its top. Read those fields with `Documents.watchHousehold`, which looks in both places as the server does. `scratch/verify_android_household_doc.mjs` saves a made-up family with the website's own code, and the data tests refuse a household field that isn't where that family has it.
- Done: the parent's Meal planner (`:feature:meals`). It shows a week of the school's menu and the family's meals, adds and removes meals, and has the meal settings. It changes the same plan as the web, one edit at a time, so nothing another device or recipe app adds is lost. The school's menu comes from MealViewer, or from our own server when that doesn't answer, and is kept in memory for three hours; unlike the web, it isn't kept after the app closes.
- Done: the parent's Reward studio (`:feature:studio`) for weapons, pet gear, furniture, pet toys, snacks and villains, and "Things you made", which takes them back. It saves the same fields as the web. "Make" asks our own server for a picture, only when the parent taps it; names, stories and Rex's lines start from the ready-made looks. A photo of a drawing is used as the picture and goes only to the family's folder. Rewards for a habit are hidden until the server can check them. Pet eggs and map surprises come later. A villain gets a reward rule of its own (`toothbrush_battle:ID`) that differs from the rule for all battles in the coins alone; the website does the same in `src/services/rewardRules.js`.
- Done: gift boxes for kids (`:feature:gifts`). A kid has the gift from the moment the parent gives it, but no page shows it until the kid opens the box. Boxes from before parents' gifts went through the server hold nothing the kid has, so they aren't shown.
- Done: "Not received" and "Give again" in "Things you made", as on the web. A gift counts as not received only when the server's records are sure: a gift from before the family's records were taken over may be used up, and nothing is said about it. The rules are in `src/utils/giftDelivery.js` and `GiftDelivery.kt`, compared by the build.
- Done: the parent's Rex page (`feature/rex`): kids can chat or not, his voice, bedtime, way of talking, chats a day, habits and phrases. Saved through `saveParentSettings`, which also tells Rex's chat. Left out because they do nothing: "Rex starts by himself" (no code on the web reads it), "Save voices offline" (Android has its own voices) and "Try talking with Rex" (needs the kid chat).

**Stop points.** After milestone 0, if the battle or pets don't run well natively, revisit the approach before rebuilding more. After milestone 4, everything for running the household exists and you can decide how much of the games to rebuild.

## 9. Family now, Play later

**Now: a private link.** No Play account is needed.

- **Where it lives:** a download page inside the web app, shown only after a parent signs in. This GitHub repo is public, so builds are never attached to its releases or left as public build files.
  Built: *Parent Portal → Safety & Screen Time → Security & Access* (`src/views/AndroidAppCard.js`, `server/androidRelease.js`). It reads `android-releases/latest.json` and `android-releases/little-heroes-<versionCode>.apk` from the private storage bucket, which no storage rule opens. `latest.json` holds `file`, `versionCode`, `versionName`, `sizeBytes`, `sha256` and `builtAt`. The *Android Release* workflow, started by hand with *Offer this build on the parents' download page* ticked, puts both there: the build first and `latest.json` last. Its run number is the `versionCode`, so each release installs over the one before. The weekly run only checks that a signed build still works.
- **Kids' tablets (Family Link):** in the parent's Family Link app, open the child, then *Signed-in devices*, pick the tablet and turn on *Apps from unknown sources*. Install, then turn it off again. Whether updates need it back on is a milestone 0 check.
- **Updates:** the app tells a parent when a new version is ready and opens the download page. Android asks before each install.
- **The alert about a new version:** the scheduled Function `ledgerAppUpdateAlert` looks at `android-releases/latest.json` every 30 minutes and queues one alert a family for each version, through the same queue as the others, so bedtime holds it back too. Only parents' phones with an older version get it: a parent's phone tells its version when it signs up (`appVersion` in `push_devices`, which needs its own index). `push_state/app_update` keeps the last version announced, so a build that is pulled back is not announced, and none twice. If the file can't be read, the log has the warning `ledger_app_update_unreadable`, and nothing else stops.
- **Google's developer checks:** from January 2027 Google starts blocking apps from unregistered developers, first in seven app stores and then for all install sources over several months. A free *limited distribution* account covers up to 50 devices with no government ID. It needs 2-Step Verification, a Google payments profile and a contact email. Registering `com.littleheroes.app` there early avoids a later block.
- **One signing key from the first install.** Android refuses updates signed with a different key, and reinstalling would lose chores still waiting to send. The same key is given to Google Play later. It is kept as a protected GitHub environment secret, with a backup held by the owner.
- **No Google sign-in for kids.** Tablets join with the household code, so supervised accounts don't affect signing in.

Google is also requiring developers of apps installed *outside* Play to be verified. That has started in some countries and expands worldwide in 2027. A free limited account covers up to 50 devices.

**Built in from the start, because adding it later is costly:**
- No ads, no advertising ID, and no analytics tied to a child.
- Google sign-in for parents only. Play's Families policy doesn't allow requiring kids to sign in through a service not approved for children.
- Every added SDK is checked against child-directed use first, including Firebase and the speech service.
- On-device speech recognition where the device supports it.
- AI chat and stories keep using the server's existing safety filters.

**Before a public launch:** privacy policy and parental consent flow, account and data deletion inside the app and on the web, data safety form, content rating, a way to report AI content, Play Integrity checks, and a legal review of children's privacy rules (COPPA). Requirements change, so recheck them then.

## 10. Testing and release

| Layer | What it covers |
|---|---|
| Unit and golden tests | Shared rules match the web exactly |
| Firebase emulator tests | Ledger, security rules, offline replay, two devices at once |
| Screenshot tests | Compose preview screenshots: phone and tablet sizes, both orientations, large text |
| UI tests | Sign-in, finish chore, approve, reject, redeem, and saying no to each permission. Run on Robolectric, which needs no Android emulator |
| Real devices | Camera, microphone, voice, push, frame rate |

- **Android emulator:** Claude's cloud environment has no hardware virtualization, so it can build the app and run the tests above but not a usable Android emulator. Tests that need one run in CI if GitHub's runners support it (confirmed in milestone 0). Your own devices cover the last row.
- **Accessibility:** 48 dp touch targets, TalkBack labels, reduced motion, captions for spoken prompts.
- **CI:** a path-filtered `android` job in `ci.yml`, included in the required `test` check, with `scratch/verify_ci_path_filters.mjs`, `AGENTS.md` and `CLAUDE.md` updated to match. Changes to shared data or the ledger also run Android's tests.
- **Release:** a workflow on `main` signs the build and puts it in private storage behind the parent download page (section 9). Google Play's internal track replaces this once there is a Play account.
- **Order:** server changes deploy before the app that needs them, and stay compatible with older app versions.

## 11. Main risks

| Risk | Plan |
|---|---|
| Two apps drift apart | Section 5; golden tests block merges |
| Android overwrites web data | Per-item writes, field allowlist, two-client tests |
| Games run poorly on older tablets | Tested in milestone 0 on the Galaxy Tab A9+; quality levels |
| Old Android versions break after a server change | Minimum version check and additive changes only |
| The rebuild stalls halfway | Every release is useful alone; web stays complete |

## 12. Still to decide

Defaults are used unless you say otherwise.

1. **Free limited distribution account.** Only the owner can open it. Default: during milestone 0. A full account can replace it before a public launch; Google allows moving from limited to full, but not back.
2. **The next sketch.** Suggested: the kids' shop.

**Only the owner can do these**, because they need the owner's accounts:

| What | When it is needed |
|---|---|
| Register `com.littleheroes.app` in the Firebase project (S6) | Before the first sign-in on Android |
| Make the permanent signing key, store it as a protected GitHub secret and keep a backup | Before the first install on a family device |
| Open the limited distribution account | Before the first install on a family device |
| Confirm `domainSyncMode` on the live household (S1) | Before Android writes any chore |

## Sources

Repo files are named inline. Outside facts, checked 2026-12-25:
[Play target API level](https://support.google.com/googleplay/android-developer/answer/11926878),
[Families policy](https://support.google.com/googleplay/android-developer/answer/9893335),
[Families data practices](https://support.google.com/googleplay/android-developer/answer/11043825),
[developer verification](https://support.google.com/android-developer-console/answer/16561738),
[limited distribution accounts](https://developer.android.com/developer-verification/guides/limited-distribution),
[2027 rollout dates](https://blog.ostorlab.co/android-requires-developer-verification-starting-from-2026.html) (third party),
[Family Link install setting](https://support.bark.us/en/articles/13461179-install-or-update-bark-on-androids-supervised-with-family-link) (third party),
[lock task mode](https://developer.android.com/work/dpc/dedicated-devices/lock-task-mode),
[SceneView](https://sceneview.dev/docs/faq/).
Versions come from Google's Maven and Maven Central. Not yet confirmed by a test or a source: Filament reading these WebP models, installing and updating on a supervised tablet, and the Android passkey origin format. Milestone 0 covers each.

## Spelling Words (S1): where things are kept

- **The rules** for the lists are in `shared/spelling.js`, for the website and the server. `node scripts/sync-ledger-core.mjs` copies them to `functions-ledger`.
- **The lists** are on each kid's profile, `households/{code}/heroes/{heroId}`, in `spelling`: the settings, this week's words with an optional hint each, and the past weeks. Only a parent changes them, through one action of the `ledger` Function, `saveSpelling`, on the website and in the app.
- **What a kid knows** (`spellingKnown`, by the word's ID) and **the practice tests** (`spellingTests`) are on the same profile and are written by the kid's device, like the other learning results. A word kept for a new week keeps its ID, so its results stay. Results go when no week uses the word any more.
- **A round pays** through `recordActivity` as `world_map`, like every other learning game: 25 coins and 20 XP, at most 20 rounds a day for all of them together. A practice test and a round with past words are rounds too.
- No new wallet rule, and no change to `firestore.rules`. The website's ordinary profile sync never sends the three fields.
- **The parent's pages** in the app are in `:feature:spelling`, under More. A word is read by the device's own voice and is sent nowhere. `SpellingRules.kt` has the web's rules for typing and is checked against `shared/spelling.js`.
- **The kids' games** in the app are in `:feature:learning`, package `spelling`, behind the Spelling Words card on the map's Learn page. Words that need practice come first, and each word counts once a round for `spellingKnown`. A missed word comes back at the end of the round, but not in the practice test. A practice test also keeps what the kid wrote in `spellingTests`.
- **Wrong letters and wrong spellings** are made from the word itself (`Puzzles.kt`). None may be a real word or another word of the list, so each is looked up in `core/contract/src/main/resources/words/english.txt`. That is the free SCOWL list, see `android/licenses/scowl-words.txt`. It has rude words too, so that one is never offered, and it is never shown or read aloud. A word without two safe wrong answers is left out of that one game.
- **The Monday reminder** is one alert for the parents at 6 PM on Monday, the day new words come home, in the family's time zone, sent by the scheduled Function `ledgerSpellingReminder` through the same queue as the other alerts, so bedtime holds it back too. It is on from a kid's first list until a parent switches it off, and comes when the list got no words in the last 3 days, so last week's words don't count (`needsNewWords`; a week keeps `addedAt`, when words last came in). It names no kid and no word, and opens Spelling words. The search for those kids needs the index on `spelling.settings.newWordsReminder` in `firestore.indexes.json`.

## Weekly new shop items (#1037): where things are kept

- **The settings and how far a week is** are in `households/{code}/ledger_config/weekly_items`, which the family's devices may read. It has numbers only: no theme, name or picture. It is off until a parent turns it on.
- **The waiting items** are in `households/{code}/series_drafts/{week}`, their pictures in Storage under `series_drafts/`. No device can read either, so no kid sees an item early, and `firestore.rules` and `storage.rules` did not change. A parent's app gets them from the `ledger` Function, after the PIN.
- **The clock** is the scheduled Function `ledgerWeeklyItems`, every half hour, on the family's own time zone. What fails is tried again on the next run until the end of the day after the making, and then left out. A lease keeps two runs from drawing the same week.
- **The making** is in `weeklyItems.ts` and `weeklyPicture.ts`: names, stories and a surprise theme from Gemma, the picture from the paid picture service (never the free one), cut out, then looked at by Gemma. An item whose picture can't be checked is not shown. When the picture service is down or set up wrong, no try is used up, the run stops after three items in a row, and the next run half an hour later goes on. At most 3 drawings an item, and 3 more tries by hand (`ledgerPictures`, the one Function a parent calls that draws). The daily stop of the picture service holds for these too.
- **Prices and bonuses** come from the table for the 120 new items (`weeklyParts.ts`), never from a model.
- **An approved item** goes in `digitalGear` (furniture in `parentCustomFurniture`) and the server's catalog in one transaction, with an ID made of the week and the part, so a second tap adds nothing twice. It is taken out of the shop on the Rewards tab like any other shop item.
- **The two alerts**, `weekly_theme` and `weekly_items`, go to parents' devices only and are the only ones that bedtime doesn't hold back.
- **The pages** are in `:feature:inbox` (`Weekly*.kt`), the settings under More.

## Voice messages between parents and kids: where things are kept

- **Messages** of both directions are in `kid_messages`. A parent's message has a `heroId`. A kid's has `fromHeroId` and `toParent: true` instead, so an older app doesn't show it to a kid. With a recording it also has `voice: {clipId, seconds}`.
- **Recordings** are in `voice_clips`, which no device can read. `getVoiceMessage` gives one to a parent, or to the kid it is for or from. They are AAC of at most 30 seconds, and the server counts the frames itself. Firestore deletes them after 30 days (`expireAt`).
- **New or not:** `seenBy` lists the parents who read or heard a message, and `markMessagesSeen` adds to it. A message from before this has no list and counts as seen.
- **A voice answer** sets `reply: "voice"` on the parent's message, and is a message of its own with `replyTo`.
- **The daily limit** for each kid (20) is counted in `voice_counts`.
- **In the app:** `:core:voice` records and plays (`VoiceNotes`), `:feature:inbox` has the parents' page and `:feature:quests` the kids' card (`KidTalk.kt`).
- On a shared tablet the app tells the server which kid is playing, as it does for quests. A kid who opens a sibling's profile can hear that sibling's messages.
