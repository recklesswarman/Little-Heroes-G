# Story evaluation

Writes 24 fixed bedtime stories against the **live** app and scores them. It calls the same routes a kid's device uses:

- the story route (`/api/gemini/bedtime-story`), four chapters, each carrying the plan;
- the image Worker, for the character sheet and two pictures per chapter;
- the picture check (`/api/gemini/picture-check`).

Optionally, Gemma also grades each finished story. Run it after changing prompts, the story engine or the picture pipeline, to see whether quality went up or down.

## Running it

- **GitHub:** Actions → *Story evaluation* → *Run workflow*. You can pick:
  - how many stories to run;
  - whether pictures are drawn;
  - which app to test.

  The report appears on the run's summary page. The full results and a picture gallery (`index.html`) are saved as the run's `story-eval` artifact for 30 days. Grading uses the `TEXT_API_SECRET` repository secret (the one the weekly seed refresh already uses).
- **Locally:** `node scripts/story-eval/run.mjs`. Options:
  - `--picture-stories 0` for text only;
  - `--stories 6` for a quick spread;
  - set `TEXT_API_SECRET` to get the grading.
- **Score saved results again** (after a scoring change; nothing is fetched): `node scripts/story-eval/run.mjs --rescore story-eval-out/report.json`

### Running time and cost

- **Text:** all 24 stories, about 96 chapter calls through the live app, plus 24 grading calls, all from the family's daily text allowance.
- **Pictures:** only a fixed set of 6 stories by default (`PICTURE_STORY_IDS` in `cases.js`), about 55 pictures with redraws.
  - Workers AI's free plan allows 10,000 neurons a day, about 100 story pictures. That allowance is shared with the family's own story nights (about 9 pictures each), and it resets at 00:00 UTC.
  - A run never asks for more than 70 pictures (`--max-pictures`), and it stops drawing as soon as the Worker reports the allowance is used up. Pictures it didn't draw are left out of the scores.
  - All 24 with pictures needs about 23,000 neurons. That is only possible on the Workers Paid plan, at about $0.15 above the free allowance.

A run takes about 15 minutes and stays under each route's per-minute limit.

## What it measures

- **Text:**
  - stories finished, and chapters that fell back to the offline writer;
  - whether the plan has a spine (goal, obstacle, two or more places), and whether those places are used;
  - whether the planted detail appears early and comes back in chapters 3–4;
  - chapter length against the writer's targets;
  - hero and companion named in every chapter;
  - side-character names reused across stories;
  - a sleepy last chapter;
  - repeated sentences, distinct titles and safety events.

  These are word-match heuristics: they flag likely problems, not proof.
- **Pictures:**
  - sheets right on the first draw;
  - pictures drawn and redrawn, and why;
  - on the kept picture: front-on poses, lettering, pink or purple, the pet's colour, and both characters visible.

  Each kept picture is judged by the same check the app runs.
- **Gemma grade (1–5):** coherence, calm for bedtime, ending payoff, fit for the age, character consistency (names, looks and pronouns) and fun. Gemma also writes the stories, so it is grading its own work: read the grades as a comparison between runs, not as an outside opinion.

## Baseline

`docs/story-eval/baseline-summary.json` holds the numbers from a reference run. A watched measure that gets worse by more than its tolerance (see `WATCHED` in `score.js`) is marked in the report and fails the workflow run, so a drop is visible.

To accept a new level, replace that file with the `summary.json` of a run you have reviewed.

The 24 stories are defined in `cases.js`. Changing them makes later runs incomparable with the baseline.
