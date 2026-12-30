# Building the new reward studio (G1, #1034, app version 4)

For the team that builds it. The Claude team drew the screens and does not build any of this (owner, 30 December). The pictures are in [README.md](README.md). "Now" below means `main` on 30 December.

## 0. Read first

- **Status of the pictures.** The owner approved all of them: 416 to 433 to be built, and then 434 to 448 ("good", 30 December). The owner also approved the price and bonus table in section 6 (30 December).
- **Ask before building** (the usual rule: prices, rewards, rules and live settings go to the lead and the owner first): section 11.
- **Standing rules.** Kids see nothing until the parent taps Publish (or Gift, or Set the goal). Only the server writes coins, prices and what a kid owns. A photo of a person never leaves the device. No bells. No pink or purple. The repository is public: made-up test content only. The website has the last priority.
- Numbers, names and pet names in the pictures are examples.

## 1. The flow

```
416 Start ─> 417 Idea ──────────────┬─> 420 Making ─> 421 / 424 / 425 / 434-437 In place ─> 427 Gift or 445 Goal
              └─ Add a drawing ─> 418 Check ─┘            │   └─> 422 / 446 / 447 Change      428 In the shop
                                  └─> 419 Nothing sent    └─> 423 (drawing switch)
Villain: 417 ─> 438 Making ─> 426 ─> 448 Change ─> "Send it to the battle"
Problems: 429 daily limit, 439 words, 440 offline, 441 leaving
```

Code now: `android/feature/studio` (`StudioViewModel.kt` steps `Kinds, Idea, Look, Details, Give, Things`; `StudioPage.kt`; `ThingsPage.kt`; `strings.xml`). The steps `Look`, `Details` and `Give` become: check the drawing, making, in place, change, gift or goal, done. "Things you made" (board 320, `ThingsPage.kt`) stays as it is.

## 2. Screen by screen

| Board | Behaviour |
|---|---|
| 416 | Eight kinds. Weapon, Pet gear, Furniture, Pet toy, Pet snack, Villain exist. **Hero gear** and **Badge or trophy** are new (section 4). "Things you made" shows the count. |
| 417 | Title "New <kind>". **Make it** only works with words that pass `KidWords` and the blocked topics. Nothing is sent before a tap. An idea chip fills the box. Chips should fit the chosen kind (the sketch shows the same three everywhere). **Add a drawing** opens the camera or gallery. |
| 418 | Four drag handles. Only the inside of the corners is kept. The tick "This is a drawing, with no people in it" must be on before either button works. **Use as it is** (cut out only, no drawing AI) or **Make it 3D**. |
| 419 | A check failed. Nothing was sent. **Take another photo** or **Describe it in words instead**. |
| 420 | Steps: drawing checked (drawings only), picture, name and story, bonus and price, put in place. **Cancel** stops the work and keeps the idea. |
| 421 | The item on a pet. Chips switch the pet (the family's pets; only the preview changes). **Change**, **New picture** (same idea, new seed, costs one picture), **Gift**, **Publish to the shop** (main button, puts it in the shop for the shown price, `heroId` as chosen). `-` and `+` change the price. |
| 422 | Name with three other suggestions, story, "Rex says", bonus kind and percent, who it is for. **Done** goes back to 421. |
| 423 | Only for items from a drawing: switch **Made in 3D** / **The drawing**. The one showing is the one that is saved. |
| 424 | Weapon in the real battle scene, held by the warriors. It must not cover a face or the villain. |
| 425 | Furniture drawn in the Hero HQ room in its slot, over the normal room. |
| 426 | Villain in the battle, its four looks (start to clean), coins for winning (`VILLAIN_COINS` 20 to 120), **Send it to the battle**. |
| 427 | Gift box: for all kids or one. **Back** returns to the item. |
| 428 | After Publish. **Done** goes to 416, **Make another** to 417 with the same kind. |
| 429 | The day's drawing limit is used up. The idea stays. Three ready-made looks of this kind (`StudioLook.all`) can be used at once, or try tomorrow. |
| 434 | Hero gear beside the kid's hero picture in a round badge. |
| 435 | Badge or trophy on the Hero HQ shelf. No bonus, say so. |
| 436 | Snack beside the pet; what one bite gives; bites in a pack. |
| 437 | Toy in the play pen beside the pet. |
| 438 | Villain only. Looks 1 to 4 are drawn one after another. **Stop** keeps nothing unless section 5.4 is built. The sketch says "You can leave, it keeps what is made": keep that line only if unfinished looks are saved, else change it to "This takes a few minutes. Stay on this page." |
| 439 | Each field shows its own reason under it (the existing `studio_problem_*` strings); Done is off until all pass. |
| 440 | Server not reached. Keep the idea, let them try again. |
| 441 | Back while a picture or an unpublished item would be lost. **Keep going** / **Stop**. |
| 442 | Section 9. |
| 443, 444 | Section 8. |
| 445 | From **Gift**: two chips, "A gift now" (427) and "For a habit". Habits come from `StudioRepository.goalHabits` (also Healthy snack and Any habit when the family has them), days 1 to `HabitGoals.MAX_DAYS` (7). Add the "A gift now / For a habit" chips to 427 too. |
| 446 | Furniture: which slot it takes (`HqPlace`). Pet gear uses the same layout with "Worn on": Head, Back, Chest, Feet (`GearPlace`). "From" is `madeBy`. **The owner wants it as a text field called "Made by", right under the name, on every Change page, and never filled in with "Mom & Dad"** (30 December). Left empty, kids see no "Made by". |
| 447 | Snack values and bites. A toy uses the same layout with "Playing gives": Joy, Energy, Tummy, All (`PetNeed`). |
| 448 | Villain: name, what it says (`voice`), coins, battle time (`seconds`, default 120), from, who it fights. |

Leaving out on purpose: the old colour, glow and shape pickers of board 317 (the picture now comes from the idea; save the defaults so the website still works), music, pet eggs and map surprises.

## 3. Layout

- **Phone 360 x 792 dp:** as drawn. Pages scroll when the keyboard is up or the font is large; the bottom buttons stay.
- **Tablets 1280 x 800 and 1408 x 880 dp:** pages with a preview have the preview on the left (about 56%) and details on the right, buttons bottom right (about 520 dp wide). Forms without a preview are one column, 640 dp wide, centred. 416 and 417 share one page (430). The 441 dialog is a normal dialog (at most about 480 dp), not the full width drawn on the tablet pictures.
- Colours are the app theme (`src/styles/theme.css` and `core/design`), fonts Plus Jakarta Sans and Quicksand.

## 4. Data

Now: `core/data/.../Studio.kt` (`StudioKind`, `NewThing`) and `HouseholdStudio.kt` (`give`, `paint`, `toSaved`). `toSaved` writes the same fields as `publishStudioItem` in `src/views/ParentStudioView.js`; keep web and app the same.

| Kind | List | Shop `kind` | Saved category and use |
|---|---|---|---|
| Weapon, Pet gear, Furniture, Toy, Snack, Villain | as now | as now | as now |
| **Hero gear (new)** | suggest `parentCustomHeroGear` | `digital_gear` | a category that `useOf()` (`HouseholdKidShop.kt`) reads as `HeroWears`; `statBonusType` `hero_xp` |
| **Badge or trophy (new)** | suggest `parentCustomCollectibles` | `digital_gear` | `category` "Badges" or "Trophies", which `useOf()` reads as `Collect`; no bonus |

For the two new kinds:

- Add them to `StudioKind`, `LISTS`, `boxCategory`, `THINGS`, `toSaved` and the web studio list.
- Write them to `digitalGear` as well as the catalog: `shopItemsIn` only shows items that are in `digitalGear` or built in. The Hero HQ shelf (`HouseholdKidHq.kt`) lists owned `Collect` items.
- **Hero gear XP would do nothing today:** `heroGearXp` (`HouseholdBrushing.kt`) looks the worn title up in the built-in `shopGear` only. It must also look in the household's `digitalGear`. The web's `getHeroGearXp` needs the same check. The server already caps XP buffs at the rule's `maxBuffPercent` (50).

## 5. Pictures

### 5.1 A new server route (needed)

Today `paint()` posts to `/api/ai/image` or `/api/story/illustration`. That handler starts with `flux-1-schnell`, cannot cut out, and returns a placeholder picture (`isFallback`) on failure. Add a studio route in `server.js` and `server/imageGenService.js`, behind `requireImageAuth` and the same rate limit:

- **Request:** kind, idea (or name of the villain look), seed, and for a drawing or a villain look the reference picture(s). The server builds the prompt; the app never sends a full prompt.
- **Worker call:** model `@cf/black-forest-labs/flux-2-klein-4b`, `cutout: true`, with the same `Origin` header the server sends now. The Worker (`cloudflare-worker/worker.js`) already has `cutout`, `POST /cutout` and `mode: "item"` (1 to 4 `referenceImages`, each at most 400 KB and under 512 x 512, prompt used as it is, 1024 square, no other model).
- **Without references** the Worker draws 1024 x 768 and falls back to other models, including klein 9B, whose licence is non-commercial and which costs about 15 times more. Give the studio a way to switch that fallback off.
- **Answer:** the picture, or a reason: `limit` (show 429), `offline` or `failed`. No placeholder SVG.
- The Worker stops at 500 units a day (one unit is about 100 neurons) and allows 30 calls a minute. The paid Cloudflare plan runs until about 29 January 2027; after that about 90 klein 4B pictures a day are free.
- Run the words through `KidWords` rules on the server too.

### 5.2 Prompts that made the shop's pictures (tested)

`STYLE` for items:

```
Soft 3D vinyl toy object, smooth matte plastic, rounded chunky shapes, rich clean colors, soft even studio light from the upper left, slight three-quarter view, whole object visible and centered with a wide margin, plain light gray background, no pedestal, no text, no letters, no people. 
```

Then `<name or idea>: <idea>`, then one of these by kind, then the tail:

- Badge: ` Made as one chunky round pin badge with a raised rim, front view.` (give it a dark face or disc, or the cut-out eats it)
- Trophy: ` One trophy standing on its base.`
- Tail: ` Only this one object, no character, no extra objects, nobody wears or holds it. No pink, no purple. Chunky toy proportions, soft matte plastic, gentle shadows.`

Words only worked better than style reference pictures for items: references leak their shape into the new one.

Villain, first look: the same style sentence with "figure" for "object", then `A funny character: <who>. Cheeky mischievous grin, thick angry eyebrows, yellow eyes. Friendly enough for a five year old.`

Villain, looks 2 to 4: `mode: "item"`, reference = look 1 scaled to 508 px (always look 1, never the previous one), same seed, prompt = style + `Draw the exact same character as in image 0, <who>: same body, exactly the same colors, same size, same pose and same camera angle. Change only this: ` + one of:

- 2: `it looks worried and annoyed, mouth a little open, one eyebrow raised, and a few patches of white toothpaste foam sit on its head and one shoulder.`
- 3: `it looks dizzy and tired, eyes half closed, tongue out, thick white toothpaste foam with bubbles covers the top of its head and both shoulders.`
- 4: `now it is friendly and good, and freshly washed. Its own colors stay exactly as they are: it is not repainted, faded or turned brown. Big friendly smile with white teeth, round happy eyes with black pupils, relaxed eyebrows, no drips, no foam, and it holds a teal toothbrush.`

**From a kid's drawing (not tested):** drawing as the first reference, one approved picture of the same kind as the second, and ask to keep the drawing's shape, colours and odd details in our toy style. Make samples and have the owner look before relying on it.

### 5.3 Checking and saving

- After the cut-out: trim, fit 512 x 512 with a 28 px margin, standing on the lower margin, save as **WebP with transparency**.
- Refuse and redraw (at most twice) when: the corners are not clear, it touches the edge, it fills the whole box, it is in more than one piece, it is very dark or almost colourless.
- Measured checks miss a wrong subject. Ask a model that sees pictures, `@cf/google/gemma-4-26b-a4b-it`: is it <the idea>, any letters, any person, anything scary.
- Storage now saves `households/{code}/studio/{id}.jpg` and `shrinkPicture` makes JPEG at 384 px, which loses the transparency. Save WebP (the storage rules already allow it) and keep the metadata `kind: studio-prop`.

### 5.4 Villain looks in the battle

A parent's villain has one `image` today (`BrushingVillain.picture`; web `BattleView.js` uses `boss.image`). Add a field with the four pictures, show them by how far the brushing has come, as the built-in villains do, and fall back to `image` for old villains. Android `feature/brushing` and the website both need it. If leaving 438 should keep finished looks, save them with the draft as they arrive.

## 6. Name, story, bonus and price

- **Name, story and voice line** come from Gemma 4 on Cloudflare, not Gemini (lead's decision; Gemini's terms don't allow apps that under-18s are likely to use). New server route; three name suggestions (422). Everything goes through `KidWords` and the blocked topics, and the voice line with `isSpoken = true`. If it fails, keep today's fallback (name from the first words of the idea).
- **Bonus and price never come from a model.** The table, taken from the owner's approved list for the 120 new items (**approved by the owner for parent-made items, 30 December**). The four steps are cheapest to best; start at the second.

| Kind | Price | Bonus |
|---|---|---|
| Weapon | 120, 220, 340, 460 | hits +10, +15, +20, +25% |
| Hero gear | 120, 200, 300, 400 | XP +5, +8, +10, +12% |
| Pet gear | 180, 220, 300, 380 | coins or XP +5, +10, +15, +20% |
| Badge | 90, 150, 220, 300 | none |
| Trophy | 120, 200, 300, 380 | none |
| Snack | 25, 30, 40, 50 | tummy, energy or joy +25, +30, +35, +40 (three bites) |
| Furniture | 80, 120, 160, 220 | none |
| Pet toy | 60, 90, 120, 160 | joy +20, +20, +25, +30 |

The pictures don't all follow the table: they show example prices, furniture with "+5 comfort" (425), toys as both "+8 joy" (423) and "+25% joy" (437), and today's snack defaults (35, 20, 20). Follow the table, and word the toy line one way.

## 7. The drawing's safety

In this order, and **in doubt, or when a check can't run, nothing is sent** (419):

1. The parent crops to the sheet (418). Only the crop is used from here on.
2. A check on the device: does it look like drawing on paper (mostly light paper, flat strokes)? There is no ready-made model; test it with made-up drawings and freely licensed photos before trusting it.
3. The parent ticks the confirmation.
4. Re-encode the crop so no place, date or camera data remain.

**Don't add ML Kit** without the owner's yes: it sends usage numbers to Google. No check is certain, so no text should promise that a photo can never be sent. "Use as it is" needs no drawing AI: cut out only (`/cutout` also sends the crop to Cloudflare, so the same checks apply).

## 8. What the kid sees (443, 444)

- **Weapon drawn in the battle** (new): `equippedWeapon` only counts for the bonus now (`HouseholdBrushing.kt`). Draw its picture at a hold point by the warriors in `feature/brushing/battle` (`DrawWarriors.kt`, `DrawStage.kt`) and in the web's `src/battle`. It must not cover faces or the villain; try phone and both tablets.
- **Clothes drawn on the pet** (new): pet gear shows in its slot only. Draw the picture on the pet in `feature/pets` (`PetArt.kt`) and Hero HQ, using an anchor point and size per pet and per place (head, back, chest, feet). Anchors have to be set by eye for each pet picture; the sketches place them by hand.

## 9. Too old version (442)

`app/.../TooOldScreen.kt` has a "check again" button now. Add **Grown-ups: update now** as the main button: ask for the parent PIN, then run the existing update flow (`feature/updates`, rules of #1028). Keep "check again" as a small text button under the message (not drawn).

## 10. Tests and order

- Checks as in `CLAUDE.md` and `AGENTS.md`; Android lint warnings are errors, and string names must differ between modules.
- New furniture words may need `HqWords.kt` and `strings.xml` in `feature/herohq`, or `HqWordsTest` fails.
- Unit tests: the new kinds' saved fields (web and app alike), `useOf` for them, hero gear XP with a parent-made item, the price table limits, limit and offline answers, the drawing check refusing photos.
- Screen tests at 360 x 792, 1280 x 800 and 1408 x 880, also with large font.
- The website's start must stay within its size limit.
- Suggested order, each a small PR: (1) server routes for picture and words; (2) WebP saving and the new studio pages for today's kinds; (3) hero gear and badge or trophy; (4) villain looks; (5) drawings; (6) weapon in battle and clothes on pets; (7) the too-old button.

## 11. Open questions for the lead and the owner

1. Answered: yes to the price and bonus table (section 6), including XP on parent-made hero gear.
2. The Gemini terms question from the #1034 research is still unanswered.
3. The weekly new items (#1037, boards 397 to 404) reuse these routes and checks, but run with no person there: post the server plan to the lead first.

Not drawn: approving from a phone alert (not asked for).

## 12. Where the sketches come from

The Claude team keeps the drawing scripts. Ask it for a changed or new board rather than editing these pictures.
