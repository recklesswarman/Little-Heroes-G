# Little Heroes for Android

Native Kotlin and Jetpack Compose, one app for kids and parents. The plan is in `docs/ANDROID_APP_PLAN.md`, the commands in section 7 of `AGENTS.md`.

| Module | What it holds |
|---|---|
| `:app` | Start, who uses the device, both navigations |
| `:core:contract` | Data and rules read from the web app at build time |
| `:core:data` | What screens may use (`Repositories.kt`, `KidRepositories.kt`) and the only code that knows Firebase |
| `:core:design` | Theme and shared parts. Kids' parts are in `KidParts.kt`, `KidIcons.kt` and `SoundAndVoice.kt` |
| `:core:pictures` | The web's pictures, and kids' buttons, tabs and prices |
| `:core:sound` | Plays the web's recordings and made-up music, several at once |
| `:core:kid` | How an area plugs into the kids' side, and its page headers |
| `:core:testing` | A made-up family, `FakeHeroServices` |
| `:feature:*` | One module for each group of screens |
| `:widget` | The widgets on the Home screen (kid, parent, fridge) and their small windows. The widgets only read `WidgetStore`, which `NewsKeeper` fills from `HomeScreenRepository` and the inbox |

## Filling an area of the kids' side

The finished app keeps the texts and pictures of all modules in one list, so a text's name may stand in only one
module (`ResourceNamesTest` in `app` checks it). A name such as `title` belongs to nobody: say whose it is.

Each area has its own module with one entry, such as `feature/shop/.../ShopEntry.kt`:

```kotlin
val shopEntry = KidEntry(ready = true) { scope, detail ->
    ShopScreen(scope, detail)
}
```

- `ready = false` shows "Not here yet" and never runs your screen. Turn it on when the area works.
- `fullScreen = { detail -> ... }` hides the main navigation. Such a screen draws to the edges, so it adds `safeDrawingPadding()` itself.
- `scope` has the `services`, the `kid` who plays and `nav`. Your screen starts fresh for each kid.
- Open another area with `scope.nav.open(KidPlace(KidArea.Learning, "math"))`. The other area reads the text as its `detail`. Pages inside an area are your own.
- Start a page with `KidPage(scope, title) { ... }`: Back button, title, points and coins.
- `viewModel { ... }` and `rememberSaveable` belong to the place you are in, and end when it closes.

**Data**
- Everything a kid finishes goes through `services.kid.activities.record(Activity.habit(...))`, `.chore(...)` or `.play(...)`. It is saved on the tablet first, sent in order, and never pays twice. `Recorded.Waiting` means it is on its way: say so, and don't add coins yourself.
- `services.kid.playTime` says whether games are open and how many game coins are left. Check it for games only.
- `services.kid.wallet` is what the server says. `services.kid.online` is false without internet.
- Need more? Write an interface and its `Household...` class in a new file in `core/data`, built on `KidHome` (`hero`, `forPlayer`, `run` and `updateHero`). Add one line to `KidServices`, `HouseholdKid` and `FakeKidServices`.
- Amounts and lists come from the web: add a line to `DATASETS` in `scripts/android/export-contract.mjs` and read it with `WebData.load`.

**Parts**
- From `:core:pictures`: `KidButton`, `KidQuietButton`, `KidTabs`, `KidPill`, `Price` and `WebPicture`.
- From `:core:design`: `KidIconButton`, `KidCard`, `KidDialog`, `KidEmpty`, `ReadAloudButton`, and `KidType` for text sizes.
- `kidIcon("M5 4l10 10")` makes an icon from a sketch's path data.
- `LocalReadAloud.current.speak(text)` reads aloud and `LocalKidSounds.current.play(KidSound.Place)` plays a click. Both are silent in tests. No bells or chimes.
- `rememberReducedMotion()` is true when nothing should move by itself.

**Tests**
- Use `FakeHeroServices().kid` and change its flows. Test wide (`w1280dp-h800dp-land-xhdpi`) and tall (`w800dp-h1280dp-port-xhdpi`), and save pictures to `build/screenshots/`.
