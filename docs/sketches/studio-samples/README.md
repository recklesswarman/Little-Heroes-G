# Samples for the AI studio (#1034, step 2)

Nothing here is used by the app. The owner decides on the style first.

- `1-villain.jpg`, `2-items.jpg`, `3-in-place.jpg`, `4-drawing.jpg`: the sheets to look at. `3-in-place.jpg` was put together by hand from pictures of the app.
- `new-items.md`: the 120 new items that wait for the owner's yes.
- `pictures/`: the 16 chosen samples, see-through WebP, 512 x 512.
- `record.jsonl`: all 21 pictures drawn, with model, seed, reference pictures and text. Also the five that were not chosen.
- `kid_drawing.png`: made up for this test. No child drew it.

Run one: `python3 draw.py <name> "<text>" [--mode item --ref picture ...] [--seed 7]`, then `python3 finish.py <name>.webp`.
Needs Python 3.12 with Pillow and numpy. Pictures are saved next to the script. It stops at 50 pictures, and at the first refusal by the Worker.
The `.raw.jpg` references named in the record are not kept here; draw the picture of that name first.
