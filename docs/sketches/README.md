# The app's sketches

These are all 409 screens that the owner approved for the Android app, as pictures. Every kid, name, number, code and school in them is made up.

## How to open them

- **On GitHub:** pick a group below. Its page shows every screen with its number and title.
- **In a copy of the repository:** `docs/sketches/<group>/<number>-<name>.webp`. An agent can open these files as pictures with its file tool. To find a screen by its number: `ls docs/sketches/*/042-*`.
- **When somebody says "board 42" or "screen 42"**, it is the picture whose name starts with `042-`.
- **Sizes:** the kids' screens are 1280 x 800 on their side and 800 x 1280 upright (names that end in `Tall`). The parent's are 412 x 906, a phone. The kids' pages have to fit the parent's phone too (360 dp wide), which most sketches don't show: use the upright one as the base.
- **They stand still.** In the owner's own copy the buttons, games and battles work. Where a picture leaves a question open, read the code of the finished page or ask the owner.

## The groups

| Screens | Group | Where it is in `android/` |
|---|---|---|
| 1 to 8, 80 to 88, 237 to 239, 264 | [Parent: Inbox, Rewards, Security, More, messages, Story controls, Brushing songs, Learning level](parent-main/README.md) | `app` (`ParentTabs`, `MoreTab`), `feature/inbox`, `feature/rewards`, `feature/security`, `feature/settings` |
| 9 to 11 | [Kids: the daily screen and alerts](kid-daily/README.md) | `feature/quests`, `core/push` |
| 12 to 15 | [Kids: the brushing battle](battle/README.md) | `feature/brushing` |
| 16 to 19 | [Kids: the shop](kid-shop/README.md) | `feature/shop` |
| 20 to 25 | [Kids: the map (Today, Explore, Learn)](kid-map/README.md) | `feature/map` |
| 26 to 35 | [Kids: pets](kid-pets/README.md) | `feature/pets` |
| 36 to 61 | [Kids: arcade and dance](kid-arcade/README.md) | `feature/arcade` |
| 62 to 79, 89 to 92 | [Kids: bedtime stories and picture books](stories/README.md) | `feature/stories` |
| 93 to 110 | [Kids: profile and hero pictures](kid-profile/README.md) | `feature/profile` |
| 111 to 132 | [Kids: Hero HQ, trophies, battle gear](hero-hq/README.md) | `feature/herohq` |
| 133 to 162 | [Kids: learning games, Letter Sounds, Math Lab](learning-games/README.md) | `feature/learning` |
| 163 to 184, 201 to 236, 240 to 263, 265 to 280 | [Kids: every villain, power and surprise in the battle](battle-more/README.md) | `feature/brushing` |
| 185 to 200 | [Kids: Dino Workout](dino-workout/README.md) | `feature/workout` |
| 281 to 292 | [Parent: kids and household](parent-kids/README.md) | `feature/settings` |
| 293 to 297 | [Parent: tasks and routines](parent-tasks/README.md) | `feature/settings` |
| 298 to 300 | [Parent: meal planner](parent-meals/README.md) | `feature/meals` |
| 301 to 304 | [Parent: screen time](parent-screen-time/README.md) | `feature/screentime` |
| 305 to 308 | [Parent: Rex](parent-rex/README.md) | `feature/rex` |
| 309 to 314 | [Parent: progress, skills, activity, coaching](parent-insights/README.md) | `feature/insights` |
| 315 to 320 | [Parent: reward studio](parent-studio/README.md) | `feature/studio` |
| 321 to 354 | [Kids: talking with Rex](rex-chat/pictures.md), [notes](rex-chat/README.md) | `feature/rexchat`, comes with #1054 |
| 355 to 389 | [Kids and parent: Spelling Words](spelling-words/pictures.md), [notes](spelling-words/README.md) | `feature/learning`, `feature/spelling` |
| 390 to 396 | [Parent: App updates](app-updates/pictures.md), [notes](app-updates/README.md) | `feature/updates` |
| 397 to 404 | [Parent: weekly shop items](weekly-items/pictures.md), [notes](weekly-items/README.md) | not built yet (#1037) |
| 405 to 409 | [Kids: goals for days in a row](habit-goals/pictures.md), [notes](habit-goals/README.md) | `feature/quests`, `feature/gifts` |

More pictures: [widgets](widgets), and the finished pages on a phone and a small tablet: [phone-menu](phone-menu), [phone-pages](phone-pages), [small-tablet](small-tablet), [spelling-app](spelling-app), [spelling-website](spelling-website).

## What the owner changed after a sketch

The newer decision counts, not the picture. All of them are in #1057, section 9.

| Screens | Now |
|---|---|
| 1, 2 | Reject asks "Reject this?" and never asks for the PIN |
| 6 | Approve right on an alert isn't built. The parent's widget can approve, with the PIN |
| 16 to 19 | Family treats and their prices come from the parent panel. On a phone, an item opens from the bottom |
| 9 to 61 | On a phone, the menu at the bottom is slimmer ([phone-menu](phone-menu)) |
| 284 | Without "Easy font" |
| 289, 292 | Without "Remove the example kids" and "Start a new one" |
| 305 to 307 | Without "Rex starts by himself", "Try talking with Rex" and "Save voices offline" |
| 315 to 320 | The reward studio gets new screens with **Publish** as the main button (#1034). They aren't drawn yet |

## The owner's own copy

[The original](https://claude.ai/artifact/T5VQ9Uiq5CrF6YHSXsTjZg) belongs to the owner and is private. The link opens **only for the owner**, so no agent has to wait for access: the pictures here are the same screens.

A Claude session that runs in the owner's account can read and change it with the `claude-artifacts` tools: `list_files` with the slug `d32e14f0-2a59-45df-8c38-e46fd1fd427f`, then `read_file` with `SKILL.md` first. Each screen is a file `project/<name>.dc.html`, with the same name as the picture here. Their places and titles are in `project/canvas.json`.

## A new screen

1. The next free number is **410**. Draw in the same style: look at the group it belongs to first.
2. Show it to the owner, in the owner's copy or as pictures, and **wait for the yes**.
3. Then add the pictures here, in the group's folder, with a line on what it does, and build it.

Only made-up content: this repository is public. No family names, household codes, email addresses or photos of people.
