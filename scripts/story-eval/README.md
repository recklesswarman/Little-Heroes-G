# Story evaluation

Writes 24 fixed bedtime stories against the **live** app and scores them. It calls the same routes a kid's device uses:

- the story route (`/api/gemini/bedtime-story`), four chapters, each carrying the plan;
- the image Worker, for the character sheet and two pictures per chapter;
- the picture check (`/api/gemini/picture-check`).

Optionally, Gemini also grades each finished story. Run it after changing prompts, the story engine or the picture pipeline, to see whether quality went up or down.

## Running it

- **GitHub:** Actions → *Story evaluation* → *Run workflow*. You can pick:
  - how many stories to run;
  - whether pictures are drawn;
  - which app to test.

  The report appears on the run's summary page. The full results and a picture gallery (`index.html`) are saved as the run's `story-eval` artifact for 30 days. Gemini grading uses the `GEMINI_API_KEY` repository secret.
- **Locally:** `node scripts/story-eval/run.mjs`. Add `--no-pictures` for text only, or `--stories 6` for a quick spread. Set `GEMINI_API_KEY` to get the grading.
- **Score saved results again** (after a scoring change; nothing is fetched): `node scripts/story-eval/run.mjs --rescore story-eval-out/report.json`

### Running time and cost

A full run takes about 20 minutes and makes:

- about 96 chapter calls;
- about 220 pictures with their checks;
- 24 grading calls.

All of these count against the live app's Gemini and Workers AI quota. It stays under each route's per-minute limit.

## What it measures

- **Text:**
  - stories finished, and chapters that fell back to the offline writer;
  - whether the plan has a spine (goal, obstacle, two or more places), and whether those places are used;
  - whether the planted detail appears early and comes back in chapters 3–4;
  - chapter length against the writer's targets;
  - hero and companion named in every chapter;
  - possible pronoun slips;
  - a sleepy last chapter;
  - repeated sentences, distinct titles and safety events.

  These are word-match heuristics: they flag likely problems, not proof.
- **Pictures:**
  - sheets right on the first draw;
  - pictures drawn and redrawn, and why;
  - on the kept picture: front-on poses, lettering, pink or purple, the pet's colour, and both characters visible.

  Each kept picture is judged by the same Gemini check the app runs.
- **Gemini grade (1–5):** coherence, calm for bedtime, ending payoff, fit for the age, character consistency and fun.

## Baseline

`docs/story-eval/baseline-summary.json` holds the numbers from a reference run. A watched measure that gets worse by more than its tolerance (see `WATCHED` in `score.js`) is marked in the report and fails the workflow run, so a drop is visible.

To accept a new level, replace that file with the `summary.json` of a run you have reviewed.

The 24 stories are defined in `cases.js`. Changing them makes later runs incomparable with the baseline.
