# Little Heroes storybook: how it works, what is wrong, and how to fix it

Review date: 2026-11-29. Code: `main` at `5c3a42c`. Live site: the GitHub Pages address, which now redirects
to the App Hosting address, build `5C3A42C`.

**How this review was done.** (1) Read the code of the whole storybook path. (2) Drove the real app in a real
Chromium browser: launched a 4-chapter story, recorded every request, every chapter, all 8 pictures and the exact
prompts the app sent (`docs/storybook-review/live-run-log.json`). (3) Generated a second full story straight from
the live story endpoint. (4) Ran controlled experiments on the live image Worker to find out which cause makes the
pictures look alike. (5) Measured page performance in the browser. (6) Reviewed the Cloudflare Worker against
Cloudflare's Workers best-practice list.

Everything marked **Verified** was observed live or measured. Everything marked **Inferred** is my reading of the
code and has not been tested.

---

## 1. Summary

### Your two complaints, and the causes

| Complaint | Real causes (verified) |
|---|---|
| "Stories are random, incoherent storylines" | (a) Each chapter is written by a separate model call that sees only a one-line recap of the earlier chapters, not where everyone is standing or what was just resolved. (b) The realm catalog forces a fixed *place* on each chapter (for Space: Asteroid Meadow, Starlight Station, Ring of Sleeping Comets, Cloud Dock), whatever the plot is. (c) The plan the story model writes is cut off mid-sentence at 80 characters before the writer sees it. (d) Nothing checks that the chapters actually fit together. (e) The prompt asks for calm and sleepy, and never for a goal, an obstacle or a payoff: in 8 live chapters the words "but, needed, must, stuck, lost, missing" appeared once in total. |
| "Pictures are always the same forest and never match the plot" | (a) My detailed picture prompt adds a **fixed, Earth-flavoured atmosphere block** (dusk, horizon afterglow, drifting fireflies) to every picture of every realm, and the "setting" sentence is the first thing dropped when the prompt is too long. (b) The moment picked from the chapter text is chosen by a word-scoring heuristic and then cut, so it often loses the scene ("the toddler stood."). (c) From chapter 2 on, the story's **first picture is sent as a reference**, and the image model copies its background. (d) The kid's character sheet shows the pair standing front-on, and the model copies that pose. (e) Named places such as "Ring of Sleeping Comets" get painted onto the picture as text. |

### The most important thing I found that you did not ask about

**Saving a story with its pictures breaks cloud sync.** The live console printed:
`[sync] push failed invalid-argument ... households/HERO-8842 cannot be written because its size (4,899,664 bytes)
exceeds the max`. Pictures are stored as full base64 text (about 450 KB each) inside the saved story, copied onto the
child's profile, and the sync size guard looks at fields that do not exist in that shape. After the first story with
pictures, every sync push fails. Details in section 6.

### What I recommend doing first (details in section 7)

1. **Picture prompt v3, built from a storyboard the story model writes** (not from word-scoring the prose), with
   realm-specific art direction, no fixed atmosphere block, and **no first-picture reference**. In my experiment this
   one change turned a hill-and-fireflies picture into a correct space scene.
2. **One "story architect" call that plans goal, obstacle, locations, hand-off state per chapter and the two pictures
   per chapter**, then write chapters from it, then a cheap continuity check.
3. **Stop storing pictures inside state** (IndexedDB or storage URLs), and fix the sync guard.
4. Compression, image sizes and Worker hardening (section 6).

---

## 2. How the storybook works today

### 2.1 Overview

```
Bedtime screen (BedtimeStoryView)
   child picks realm + moral (+ optional wish), narration mode          [src/views/BedtimeStoryView.js]
        |
        v
bedtimeStoryService.startStory()  builds the session + child context   [src/services/bedtimeStoryService.js]
        |   generateAct(n) for n = 1..4, one chapter per call
        v
 Tier 1: POST /api/gemini/bedtime-story  (App Hosting / Functions)      [server/geminiService.js]
 Tier 2: same engine inside the browser (Firebase AI Logic) if tier 1 fails  [src/services/firebaseEngineAdapter.js]
 Tier 3: offline "weaver" (templates, no AI)                            [src/data/bedtimeStoryData.js]
        |
        v
shared story engine                                                     [shared/storyEngine/*.js]
   buildRequest -> planBible (chapter 1 only) -> writeChapter -> validate -> formatChapter
        |  returns: text, summary, blocks, scenePlan (2 picture prompts), storyBible
        v
client attaches pictures                                                [src/services/bedtimeIllustrationService.js]
   -> Cloudflare Worker (FLUX.1 schnell, or FLUX.2 klein with reference images)   [cloudflare-worker/worker.js]
        |
        v
screen shows chapter text + Scene 1/Scene 2 picture; narration reads aloud; auto-advances; saved to bookshelf
```

Fixed facts: 4 chapters, about 120-150 words each (**Verified**: 122-148 words in the 8 live chapters, about 4 minutes
read aloud), a **calm** register, kid-safe by several layers (section 2.6).

### 2.2 What the child chooses, and what the app adds (the request)

`buildStoryRequestBody()` sends this to the server for every chapter (**Verified**, copied from the live request):

```
heroName, heroId, petId, petName, petSpecies ("T-Rex"),
heroLook ("in a green dragon-hood explorer outfit")   <- from the avatar table
heroHair ("straight black hair"), petSkin ("sunny golden yellow")   <- the kid's fixed "character sheet"
ageBand "5-6", tone "calm", pronouns "they", petPronouns "they"
avoidTopics [], researchEnabled true, parentIdeas []     <- parent controls
realmId "space", moralId "brave_dark", customWish ""
actNumber 1..4, previousChoice, userChoices
recentTitles, recentArchetypes, ledgerDigest, recurringCharacters   <- what this child has had before
storyBible (null for chapter 1, the plan for chapters 2-4), previousChapters (one-line recaps)
```

The server is stateless: the plan (`storyBible`) and the recaps travel back and forth through the browser.

### 2.3 Where the words come from (three tiers)

1. **Server route** `/api/gemini/bedtime-story` (App Hosting; classic Firebase Hosting rewrites it to a Cloud
   Function). Uses Gemini `gemini-3.7-flash` through `makeGeminiGenerate` (`shared/storyEngine/gemini.js`).
2. **In-browser engine**: the same engine runs in the browser with Firebase AI Logic when the server route fails.
3. **Offline weaver**: template stories from the data file, used when there is no model at all (or the model's chapter
   fails validation three times).

**Verified live:** all 8 chapters I generated came back `source: "llm"`, no fallbacks, no safety events.
**Note:** `github.io/Little-Heroes-G` now redirects (`location.replace`) to the App Hosting address, so everything
below ran on App Hosting.

### 2.4 The engine, step by step (`shared/storyEngine/`)

| Step | File | What it does |
|---|---|---|
| Request | `engine.js buildRequest` | Cleans everything. Only the hero name is required; the rest are *suggestions* the planner may use or ignore. |
| Plan (chapter 1 only) | `engine.js planBible` + `bible.js buildBiblePrompt` | One model call returns the **story bible**: title, 2-5 characters (name, motivation, traits, "visualSheet"), `plotDNA` (setting, conflict, helper, twist, resolution, centralObject, arc, problemType, twistType) and **four one-sentence beats**. If the plot is too close to one this child already had (ledger), it plans again, up to 3 times. |
| Seeds | `seeds.js`, `seedPool.js`, `seedPoolReviewed.js` | 3 abstract "story sparks" are added to the planner prompt as optional ideas (weekly job fills the reviewed pool; section 2.7). |
| Write | `writer.js writeChapter` | One model call **per chapter** from the bible, the beat, the place, and the one-line recaps. Up to 3 attempts. |
| Validate | `writer.js validateWritten`, `safety.js` | Hero name present, blocked words, avoid-topics, no question marks in narration, no pink/purple, length 70-260 words, the beat's named characters appear. **It does not check that the story makes sense.** |
| Format | `formatter.js formatChapter` | Adds display blocks, whisper line, breathing cue, sleepy cue, and a **scenePlan**: 2 picture prompts. |

### 2.5 The two prompts, as the model sees them

**Planner prompt** (`buildBiblePrompt`), condensed and annotated:

```
You are planning a calming 4-chapter bedtime story for a child aged 5-6. Plan only; do not write the story.
REQUIRED: The child's name is "<hero>"...  [pronoun rules]
SUGGESTIONS (optional): Companion pet..., Setting idea: <realm name> (<subtitle>), Gentle lesson idea:
   <moral name> - <guidance>, Parent's wish..., Fresh spark: <3 abstract seeds>
TONE: very calm, slow and soothing...
FRESHNESS: do not reuse these titles/plot types / problems / twists / objects this child already had...
THEME LABELS: one problemType and one twistType from fixed lists.
RULES: gentle, no danger. Never pink or purple. "Give every recurring character a fixed name, a clear kind
   motivation, and a short fixed visual description."
Return JSON: title, tone, characters[{name, role, pronouns, motivation, traits, visualSheet "6-10 words"}],
   plotDNA{setting, conflict, helper, twist, resolution, centralObject, arc, problemType, twistType},
   beats[4 x {summary, characters}]
```

What is missing: a **goal** the hero can *see*, an **obstacle**, any **cause-and-effect** between beats, any
**plant and payoff**, and the **places** of each chapter. After the model answers, `normalizeBible` cuts each
`plotDNA` field to 80 characters (see the cut-off lines in section 4).

**Chapter prompt** (`buildChapterPrompt`), condensed:

```
You are a gentle children's bedtime author writing chapter N of 4 for a child aged 5-6.
STORY: "<title>". Tone: ...   THE HERO IS "<name>"...   [pet species/pronoun rules] [avoid topics]
CAST (keep names, looks and motivations exactly consistent; do not invent new named characters): <list>
PLOT: setting <plotDNA.setting>; problem <conflict>; key object <centralObject>; resolved through <resolution>.
STORY SO FAR: Chapter 1: <one-line recap> ...            <- the ONLY memory of earlier chapters
THIS CHAPTER: <beat summary>   Stage: <fixed template line>   Place: <realm.subBiomes[chapter]>   <- forced place
Characters present: ...
RULES: About 120-170 words ... Do NOT ask any questions ... Never use pink or purple ... banned stock phrases
Return JSON: title, chapterText, summary, whisperLine, sleepyCue, moralReflection, sceneMood, weatherParticles, keyProps
```

The four fixed "stages" are: gentle departure and curiosity; a whimsical encounter; a calm cooperative resolution;
cozy slumber. Chapter 4 is by design only the goodnight, so the real plot has **three chapters, about 400 words**.

### 2.6 Safety layers

Wish sanitizing and injection filter (`safety.js sanitizeWish`); blocked-word and avoid-topic check on every field and
chapter; hero-name check; API safety settings; the parent's avoid-topics (additive); the safety log (reason codes
only, never the rejected text); output escaped before display; offline fallback if a chapter fails three times.
Companion-chat has its own guard (`companionGuard.js`). None of this was changed in this review.

### 2.7 Memory, novelty, parent controls

* **Ledger** (`ledger.js`, `memory.js`): after a story, a small fingerprint (conflict, twist, object, plus two
  theme labels from fixed lists) is stored per child, newest 30. A new plan too similar to one in the ledger is
  re-planned (`REPEAT_THRESHOLD`). Friends the child has met can return.
* **Seeds**: 79 baseline sparks plus reviewed ones. A weekly GitHub job reads Simple English Wikipedia and Project
  Gutenberg, asks Gemini for abstract one-line sparks, filters them and opens a pull request for a person to review.
* **Parent controls** (`controls.js`, Story Controls tab): reading level, tone, pronouns for child and pet, topics to
  avoid, research on/off, the parent's own ideas, safety log.

### 2.8 How the pictures are made

1. **Scene plan** (`scenes.js buildScenePlan`, run on the server inside `formatChapter`): for each of the two halves of
   the chapter it makes a **short prompt** (about 40 words, for old SDXL models) and a **detailed prompt**
   (110-185 words, for FLUX): camera shot (different for the two scenes), "what is happening" (a sentence picked from
   that half by a word-scoring heuristic), the hero and pet look sheets, the setting, a fixed per-chapter
   atmosphere, and a palette sentence. Names become plain nouns.
2. **Character sheet** (`characterSheet.js`, `characterSheetService.js`): one picture per kid of their hero and pet on
   a plain cream background, drawn once with FLUX and kept on the device. Hair colour and pet colour come from the
   hero id. This is why the avatar and pet "feed perfectly" into the pictures.
3. **References**: every picture is sent with the character sheet, and from chapter 2 on **also the story's first
   picture** (`storyReferenceImages`). With references the Worker uses **FLUX.2 klein 4B**; without, FLUX.1 schnell.
4. **Worker** (`cloudflare-worker/worker.js`): origin allow-list, rate limit, model chain, reference handling, edit and
   cut-out features. Returns the image as a base64 data URI in JSON.
5. **Client** (`bedtimeIllustrationService.js`): cache per scene, 22-35 second timeouts, a backup route through the
   server, and a drawn SVG placeholder if everything fails. The two scenes appear as "Scene 1: Journey / Scene 2:
   Climax" tabs.

**Verified timings** (live): chapter 1 text 14.7 s (plan plus write), chapters 2-4 5-7 s each; pictures 5-7 s each
with klein, 2 s with schnell and no reference.

### 2.9 Narration, saving, picture books

* Narration: Kokoro voice on the family Pi when reachable (`/api/local/story-audio`), else Piper or the browser voice.
  Auto-advances the page when speech ends, or waits for the parent in Parent Read Aloud mode.
* Saving: `saveBedtimeStory` writes the whole session (text **and base64 pictures**) into
  `state.bedtimeStoryLibrary` and into the child's own `bedtimeStoryLibrary`, then saves state.
* Picture Books: a separate StoryWeaver search (`server/storyweaverService.js`); unrelated to generated stories.

---

## 3. What I saw live (browser)

![the 8 pictures of one live story](storybook-review/live-8-pictures.jpg)

The story was in **space**: a tired comet, a floating station, the shadow of a moon, a Ring of Sleeping Comets, a
cloud dock. Seven of the eight pictures are the same two characters standing front-on on a **green hill with
mountains and fireflies**; only the chapter 4 porthole differs. The comet appears only as a small ball in the last
picture.

![chapter 3 on screen](storybook-review/live-chapter3-screen.jpg)

The text says "mint green spacesuit floating through hushed blue space"; the picture shows the dragon-hood child on a
hill. The story model invents its own outfits and colours (sailor tunic, mint spacesuit, "moss-green T-Rex") while the
pictures use the kid's character sheet (dragon hood, golden-yellow T-Rex). **Two sources of truth for how the heroes
look.**

Live chapters, in short (full text in `live-run-log.json`):

* **Story 1 (Space, Bravery in the Dark).** Cinder the comet wobbles off course; Rex takes the lead; they walk through
  the shadow of a moon and find the Ring of Sleeping Comets; Cinder sleeps at the cloud dock. Readable, but the
  "problem" is never stated or solved (ch 3: Cinder "began to glow", ch 4: Cinder "dimming to a soft gray glow"),
  and each chapter opens by describing a new place.
* **Story 2 (Pirate Lagoon, Sharing, hero "Maya").** One starlight pebble; two friends; they pass it back and forth and
  its glow multiplies. Chapter 1 is titled "Dew on the Ferns", with "sea ferns" and "mossy dunes" on a lagoon beach:
  jungle words in a pirate realm. The dolphin helper in the plan appears in chapter 2 and the plot works, but there is
  no tension anywhere.

Measured across the 8 chapters: 122-148 words each; 4 of 8 open with a place-name sentence; the word list is
dominated by *velvet, soft, sleepy, gentle, warm, starlight*; goal/conflict words ("but, needed, must, stuck, lost,
missing, worried") total **1**.

---

## 4. Why the plots feel incoherent (root causes)

| # | Cause | Where | Evidence |
|---|---|---|---|
| P1 | **Plan fields cut at 80 characters.** The writer is told `problem A line of drifting comets is tired because the leader has been glowing bright at; resolved through The comets learn to take turns leading and resting in the peaceful darkness, dri`. | `bible.js normalizeBible` (`field(..., 80)`) | Verified in the live response (conflict, twist, resolution, arc and helper are all cut). |
| P2 | **Fixed place per chapter from the realm catalog**, independent of the plot. | `writer.js` (`Place: ${biome}`), `bedtimeStoryData.js` (`subBiomes`) | Verified: Space chapters open at the 4 catalog places in order; 4 of 8 chapters open on a place-name sentence. The plan's own `setting` is ignored for placement. |
| P3 | **Thin memory between chapters.** The writer sees one recap sentence per earlier chapter (at most 3, 240 characters each), not the last sentences, not who is where, not what is held, not what is still open. | `engine.js cleanSummaries`, `writer.js` | Verified in the requests: `previousChapters` is a list of single sentences. |
| P4 | **Chapters are written one at a time with no look ahead** and no outline of how the problem escalates: the beats are one-sentence labels with no causal link. | `bible.js` beats | Story 1: the problem changes between chapters (the comet's tiredness becomes Rex leading becomes the moon's shadow). |
| P5 | **No coherence check.** Validation covers safety, name, length and cast presence. Nothing asks "did the beat happen, is the object used, does ch N start where N-1 ended, is the problem resolved by the hero's action?". | `writer.js validateWritten` | By reading the code; consistent with the live stories passing with no issues. |
| P6 | **Prompt asks for calm and sleepy, never for a goal, an obstacle or a payoff.** The four stage lines are fixed templates; chapter 4 is only a goodnight. | `bible.js BEAT_STAGES`, `buildChapterPrompt` | Verified: 1 conflict/goal word in 8 chapters. |
| P7 | **The model invents the heroes' looks**, contradicting the picture sheet. The request carries `heroLook`, `heroHair`, `petSkin` but the story prompts never mention them. | `buildChapterPrompt`, `buildBiblePrompt` | Verified: "sailor tunic", "mint green spacesuit", "moss-green T-Rex" vs the sheet. |
| P8 | **Realm vocabulary leaks across realms** (the moral text says "stars and fireflies"; the planner suggests ferns and moss). | `BEDTIME_MORALS` guidance, planner | Verified in story 2 (ferns, mossy dunes at a lagoon). |
| P9 | **Short chapters** (120-170 words) leave about 400 words for a three-chapter plot. | `buildChapterPrompt` rules | Verified: 122-148. |

---

## 5. Why every picture is the same forest (root causes and the experiment)

I took the exact chapter 3 picture prompt the app sent, and the exact reference images, and re-ran it on the live
Worker in five ways (same seed):

![experiment](storybook-review/experiment-causes.jpg)

| Run | What was sent | Result |
|---|---|---|
| E0 | As sent: app prompt + character sheet + first picture | Green hill, foliage, fireflies: **reproduces the complaint** |
| E1 | App prompt + character sheet only | No hill, but the same front-on pose; the place name was painted as text ("Ring of Sleeping Comets") |
| E2 | App prompt, no references | Different, friendlier pose and no hills, but the characters drift from the sheet |
| E3 | **Storyboard-style prompt** (explicit place, no ground, props, action) + sheet only | **Correct space scene**: platform among planets, lantern, ring of comets, characters match |
| E4 | Same storyboard prompt + sheet + first picture | Still a space scene; a little foliage creeps in at the bottom corners |

So the causes, in order of strength:

* **I1 (strongest): the prompt does not describe the scene.** The detailed prompt (written by me) puts a fixed block
  after the story moment: *"It is dusk with the very first stars appearing. Lighting: warm golden afterglow low on the
  horizon under a cool teal sky. In the air: a few drifting fireflies."* That is an Earth-nature scene whatever the realm
  is. The "setting" sentence is the first thing the word-budget drops (verified: absent from all 8 live prompts).
  The palette also says "fresh emerald green".
* **I2: weak "moment"**. `extractSceneMoment` picks the highest-scoring sentence, removes "abstract" words, and caps
  at 46 words. Live result: `What is happening: The Moonlit Asteroid Meadow drifted softly in the velvet-dark space,
  where smooth stones floated like slumbering islands. the toddler stood.` and `The hero is ... a cozy.`
  (the outfit is cut mid-phrase). The action of the chapter (comet wobbling off course) never reaches the prompt.
* **I3: the first-picture reference** carries its background into every later picture (E0 vs E3/E4).
* **I4: the character sheet is a front-on standing pose**, and the model reproduces it ("two people posing").
* **I5: names painted as text.** Hero, pet and friend names are swapped for nouns, but place and object names
  ("Ring of Sleeping Comets") are not.
* **I6: no storyboard.** Pictures are derived by regular expressions from prose that was written without pictures in
  mind. The story model never says what should be drawn.
* **I7 (smaller): a different random seed for every picture**, so the style drifts between pictures.

Also: the scene tabs are always labelled "Journey" and "Climax", even for a goodnight scene.

---

## 6. Other defects found (outside your two complaints)

1. **Cloud sync breaks after the first story with pictures (Verified).** `saveBedtimeStory` stores the story with the
   pictures as base64 (`acts[].imageUrl`, `imageUrlB`, about 450 KB each), once in `state.bedtimeStoryLibrary` and again
   on the child's profile. `firestoreSyncService` strips only `coverImage` and `pages[].image`, which this shape does
   not have, so the household document reaches about 4.9 MB against Firestore's 1 MiB limit and **every push fails**
   from then on (and the browser's own storage limit of about 5 MB is at risk too). Effect: approvals, points and
   other changes stop syncing across devices.
2. **Page weight (Verified, desktop, no throttling).** LCP **6.5 s** (poor; good is under 2.5 s), FCP 0.64 s,
   CLS 0.047 (good), TBT about 170 ms (good), **31.5 MB transferred** on first load, 52 requests. The main script is
   **5.47 MB and is sent uncompressed** (no `content-encoding` even when the browser offers br/gzip); the CSS is 357 KB
   uncompressed. 24 pet PNGs at 1024 by 1024 are about **1.1-1.2 MB each (25 MB in `public/assets/pets`)** and load
   straight away. Under a throttled phone profile (1.6 Mbps, 150 ms, CPU 4x) the page did not finish loading in
   2 minutes. Assets are correctly cached for a year (immutable), and the page has no layout-shift problems.
3. **Third-party analytics in a children's app (Verified).** Each page view posts to
   `meshlink.tail9d175a.ts.net/umami/api/send` (a Tailscale address). Worth a decision on privacy and consent.
4. **GitHub Pages is now only a redirect** to App Hosting (`location.replace`). Not a defect, but anyone testing "Pages"
   is really testing App Hosting.
5. **`label` check always red on new PRs** until `labeler.yml` is on `main` (fixed by PR #105; should pass from the next
   PR on; not yet confirmed).
6. **Cloudflare Worker, against Cloudflare's best-practice list (Inferred from the code):**
   * `compatibility_date = "2024-09-23"` is over two years old; update it (and run the Worker tests).
   * Observability: logs are on, **traces are not** (`[observability.traces] enabled = true`). Use structured JSON logs.
   * The request body is parsed with `await request.json()` with no size cap; a request can carry two 400 KB images, so
     cap `Content-Length` (about 1.5 MB) before parsing.
   * Every picture is regenerated from scratch, including the same prompt and seed twice. A Cache API key on
     (prompt, seed, references hash, model) would save quota and time; an AI Gateway in front of Workers AI would add
     logging, caching and cost control.
   * The image comes back as a **base64 string inside JSON** (about 700 KB-1 MB per picture, about 33% larger than
     binary). Return binary and let the app turn it into a Blob.
   * No generated types (`wrangler types`) and no Worker tests beyond the pure functions; `Env` bindings are used
     untyped. Rate limiting is per IP only.
   * The Worker has no shared secret (by design); the origin list contains `http://localhost:3000` in production.
   Good already: no secrets in code, no `Math.random`, no module-level request state, errors from every model are
   reported, origin allow-list and rate limit are present.

---

## 7. Plans

Effort: S = a day or less, M = 2-4 days, L = about a week. All plans keep the kid-safety layers and the existing
fallbacks. Each phase can ship alone.

### 7.1 Plot: make the four chapters one story

**Principle.** A bedtime story still needs a tiny shape: *someone wants something concrete, something gentle is in
the way, a helper and a clue appear, the hero's own kind action solves it, then rest.* Right now only the "rest" is
specified.

**Phase A: stop the damage (S).**
* Raise the plot-field limit from 80 to about 220 characters and keep whole sentences (end on punctuation, no mid-word
  cut). Ask the planner for one sentence per field.
* Put `heroLook`, `heroHair`, `petSkin`, `petSpecies` into both prompts as **fixed** facts ("the hero wears X; do not
  describe other clothes"); keep invented looks only for friends. The bible's hero and pet `visualSheet` are
  overwritten by the sheet.
* Pass the **last two sentences of the previous chapter** plus a one-line "state" to the writer, not only the recap.
* Replace the fixed stage lines with beat-specific instructions (see Phase B).
Verify: unit tests on field length and prompt content; run 10 live stories and read them.

**Phase B: a real story spine (M).** New planner output (**the "story architect"**), replacing loose `plotDNA` and beats:

```jsonc
{
  "title": "max 5 words",
  "logline": "WHO wants WHAT, but WHAT is in the way, and HOW kindness solves it (1 sentence)",
  "want": "a concrete, visible goal (e.g. 'bring the sleepy comet to the Ring of Sleeping Comets')",
  "obstacle": "a concrete thing, not a feeling (e.g. 'its light is too dim to find the way')",
  "keyObject": { "name": "brass lantern", "rule": "glows brighter when two friends hold it together" },
  "plantsAndPayoffs": [ { "plant": "ch1: Cinder's dust sparkles when touched", "payoff": "ch3: the dust lights the path" } ],
  "locations": [ { "id": "L1", "visual": "what you SEE in two sentences, in realm vocabulary", "mood": "..." } ],   // 2-3, plot-chosen
  "chapters": [
    { "n": 1, "location": "L1", "goal": "...", "events": ["2-3 concrete events"],
      "mustInclude": ["keyObject", "the plant"],
      "endState": { "where": "...", "holding": "...", "present": ["..."], "solved": false, "openQuestion": "..." },
      "scenes": [ { "moment": "visible action", "shot": "wide|close|over-shoulder", "light": "...", "props": ["..."] },
                  { "moment": "...", "shot": "...", "light": "...", "props": ["..."] } ] },
    "... chapters 2 to 4 ..."
  ]
}
```

* The realm stops dictating four fixed rooms; it supplies **vocabulary and art direction** (nouns, props, what to avoid).
  The architect chooses 2-3 locations inside the realm.
* The writer gets the chapter's `goal`, `events`, `mustInclude`, the previous chapter's real `endState` and last two
  sentences, and must return its own `endState` (what actually happened).
* Chapter 4 keeps the goodnight but also pays off the last plant (so the ending is earned).
* Length: chapters 2-3 about 170-230 words (more plot), chapter 1 and 4 about 130-170, total about 700 words.
* Add **tension words** to the prompt ("a small worry or obstacle the hero feels in chapters 1-2; never frightening").

**Phase C: write the whole arc together (M).**
* Call 1, architect (planning, low temperature, may use a short "thinking" budget). Call 2, write **chapter 1** straight
  away so narration starts. Call 3, in the background while chapter 1 is being read (it takes about a minute), write
  **chapters 2-4 in one request** that sees the full outline and chapter 1. One request for three chapters is what
  fixes continuity; it also halves the calls compared with today's four.
* Keep per-chapter fallback to the old path if call 3 fails or is invalid.
* Use Gemini's JSON response schema for the architect output (fewer parse failures than free JSON).
Trade-off: chapter 1 stays at about 15 s (the same as today); chapters 2-4 arrive earlier than they do now.

**Phase D: a continuity editor (S-M).**
* After chapters are written (in the background), one cheap model call with a short rubric: *Does each chapter start
  where the last ended? Is the goal clear by the end of ch 1? Is the obstacle solved by the hero's action in ch 3? Is
  the key object used? Do looks match the sheet? Any place or object word from another realm? Any repeated opening?*
  If a check fails, rewrite **only that chapter** once with the judge's note.
* Also deterministic checks (no model): key object mentioned in ch 2 and 3, hero named in each chapter, no sentence
  starting the same way twice, realm-forbidden words, outfit words not in the sheet.

**Phase E: measure it (M, run it before and after A-D).**
* A **fixed set of 24 test stories** (4 realms × 6 morals, some with named heroes, wishes and parent ideas), stored in
  the repo; a script generates them and scores them with the rubric above plus counts (truncated fields, conflict words,
  place-opening sentences, repeated vocabulary).
* Run it nightly as a manual or scheduled workflow with the Gemini key; fail when scores drop. This stops quality from
  silently regressing and lets you compare model versions (for example a stronger model for the architect only).
Success measures I would use: 0 truncated plan fields; the goal stated by the end of chapter 1 in at least 90% of
stories; the key object in chapters 2-4 in 100%; judge score at or above an agreed threshold; opening-sentence
variety; and, by eye, the 24 stories read with no "what just happened?" moments.

### 7.2 Pictures: draw what happens

**Phase P1: prompt v3 from the storyboard (M).**
* Build each picture prompt from the **architect's `scenes[]` fields**, not from word-scoring the prose. Template:
  `style + shot + location.visual + action (moment) + props + characters (fixed look sheets) + pose + light + palette`.
* Drop the fixed atmosphere table. Light and mood come from the scene and the realm. Give each realm **art
  direction**: Space = "stars, nebulae, planets, comets, floating platforms, no ground, no trees"; Jungle = ferns,
  giant leaves, volcanic steam; Pirate Lagoon = sea, sand, boats, shells; Castle = stone, candles, tapestries.
  Fireflies and hills only appear if the location says so.
* Never put the setting in the first thing that gets cut: reserve its words in the budget; cut the "finish" sentence and
  the extra atmosphere first.
* Strip **proper nouns of places, titles and objects** (not just character names). Describe instead ("a huge glowing
  ring of tiny sleeping comets").
* Fix the cut-off sentences in the moment and the outfit (raise the caps, cut at clause ends).
* Add a **pose line** ("not standing front-on; the two are doing X, looking at Y").
* One **base seed per story** (plus the chapter number) for a steadier style.
Verify: re-run E0-E4 style experiments for all 24 test stories; contact sheets reviewed by you.

**Phase P2: references (S).**
* Send **only the character sheet**, not the first picture (E1/E3 vs E0/E4). If extra consistency is wanted, send the
  first picture only for chapter 2-4 pictures that share its location, and say "use image 1 only for the character's
  face and outfit, not the scenery".
* Optionally try FLUX.2 klein **9B** for story pictures (higher quality, already allowed on the Worker).

**Phase P3: check the picture (optional, M).**
* A vision model (Gemini Flash or a Workers AI vision model) answers 3 yes/no questions per picture: *Does it show
  {location.visual}? Is there any text or lettering? Are both characters visible?* One regeneration if it fails.
  Costs one extra call per picture; run it behind the "turn page" so the child never waits.

**Phase P4: small things (S).** Tab labels from the scene ("Meeting Cinder", "Resting"), not "Journey/Climax"; show
chapter text while pictures load (already true); allow the parent to regenerate a picture.

### 7.3 Platform fixes found along the way

| Fix | Size | Notes |
|---|---|---|
| **Stop saving pictures inside state** | M | Store pictures as Blobs in IndexedDB (or upload them to storage and keep a URL); the saved story keeps small references plus a thumbnail. Fix the sync guard to strip `acts[].imageUrl/imageUrlB`. Add a size test: a story with 8 pictures must keep the household document under 600 KB. **Highest priority platform fix.** |
| Compression | S | Turn on gzip/brotli for App Hosting (Express `compression`) or serve the build through Hosting; expect about 5.5 MB to about 1.2 MB for the main script. |
| Image weight | S-M | Convert the 24 pet PNGs (1024 px, 1.2 MB) to WebP at 512 px (about 40 KB each); lazy-load; split the 5.4 MB script by route (the story view, arcade and analytics can load on demand). Target LCP under 2.5 s. |
| Worker hardening | S | New `compatibility_date`; traces on; structured logs; `Content-Length` cap; Cache API by prompt+seed+refs; binary responses; generated types; a test that runs the Worker in `workerd`; consider an AI Gateway. |
| Analytics | S | Decide whether a children's app should send analytics to a Tailscale host; if kept, add consent and remove identifiers. |

### 7.4 Suggested order

1. P1 and P2 (a day or two; the visible win, safe to ship alone), plus the Phase A plot fixes.
2. The picture-storage and sync fix (before more stories are saved).
3. Phase B-C (new architect and one-call arc) with Phase E running so we can prove it is better.
4. Phase D, P3, performance and Worker hardening.

---

## 8. Options considered, trade-offs, and my position

| Option | For | Against | Verdict |
|---|---|---|---|
| Keep four independent chapter calls, just fix prompts (Phase A) | Smallest change | The continuity problem (P3, P4) remains | A is necessary, not enough |
| Architect + chapter 1 + one call for chapters 2-4 (B+C) | Fixes continuity and gives pictures a storyboard from the same author; fewer calls | Chapters 2-4 depend on one call (needs fallback) | **Recommended** |
| Write all four chapters in one call | Best coherence | First chapter slower (about 25 s); long wait before bedtime reading starts | Good for pre-generated "tonight's story", not for live start |
| Generate stories ahead of time (queue tomorrow's story tonight) | Zero wait, can run the judge and regenerate | Cannot react to the child's choices or wish; needs a place to store them | Worth a later experiment |
| Bigger model for the architect only | Better plots for a small cost | Latency | Try after Phase E exists |
| Add a story-structure "library" (fixed arcs like *lost thing*, *borrowed light*) | Reliable shape | Risk of repeating the same few plots (we already have a ledger) | Use the existing theme labels as arc templates inside the architect prompt |
| Vision check on every picture (P3) | Catches off-scene pictures | Extra cost and latency | Optional; only after P1/P2 |

**Riskiest assumptions.** (1) That "a goal, an obstacle and a payoff" will still feel calm enough at bedtime. I would
keep obstacles mild (a worry, not danger) and test with you reading five stories aloud. (2) That a single call for
chapters 2-4 stays within the output limit and the writing quality does not drop (cheap to test). (3) That FLUX
follows a storyboard prompt reliably across all four realms (E3 says yes for Space; I have only tested one realm).

**Traps to avoid.** Making prompts longer without making them more specific (more words did not help; the right words
did). Tuning pictures only on the offline weaver text (it is more poetic and less concrete than Gemini's). Adding
checks that quietly reject good chapters and push everything to the offline fallback.

---

## 9. Evidence files

| File | What it is |
|---|---|
| `docs/storybook-review/live-run-log.json` | Live run: every story request/response, every picture prompt, models used |
| `docs/storybook-review/live-8-pictures.jpg` | The 8 pictures of the live space story |
| `docs/storybook-review/experiment-causes.jpg` | Experiments E0-E4 on the live Worker |
| `docs/storybook-review/references-sheet-and-first-picture.jpg` | The two reference images the app sent from chapter 2 |
| `docs/storybook-review/live-chapter3-screen.jpg`, `live-home.jpg` | Screens from the browser |

Limits of this review: one full live story through the browser plus one through the API (the sample is small);
Gemini's own internal behaviour is only seen through its output; I did not test the in-browser tier or the offline
weaver; performance numbers are from one sandbox machine and network.
