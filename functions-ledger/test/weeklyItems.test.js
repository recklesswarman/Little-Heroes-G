import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const { weekAt, readSettings, glance } = require("../lib/weeklyItems.js");
const { finishPicture, looksRight, drawPicture } = require("../lib/weeklyPicture.js");
const { PARTS, PRICES, bonusOf, savedItem, shapeOf } = require("../lib/weeklyParts.js");

const at = (iso) => Date.parse(iso);
const settings = readSettings({ weeklyItemsOn: true });
const NY = "America/New_York";

test("off until a parent turns it on, with the times and price of board 404", () => {
  const first = readSettings(undefined);
  assert.equal(first.on, false);
  assert.deepEqual([first.askAt, first.makeAt, first.maxPrice], [{ day: 6, minute: 1290 }, { day: 0, minute: 1290 }, 300]);
  assert.equal(first.parts.length, 11);
  assert.ok(!first.parts.includes("music"));
});

test("asks on Saturday, makes on Sunday, stops after Monday, on the family's clock", () => {
  const phase = (iso, zone = NY) => { const week = weekAt(settings, zone, at(iso)); return `${week.id} ${week.phase}`; };
  assert.equal(phase("2026-12-27T02:29:00Z"), "2026-12-19 over");
  assert.equal(phase("2026-12-27T02:30:00Z"), "2026-12-26 ask");
  assert.equal(phase("2026-12-28T02:29:00Z"), "2026-12-26 ask");
  assert.equal(phase("2026-12-28T02:30:00Z"), "2026-12-26 make");
  assert.equal(phase("2026-12-29T04:59:00Z"), "2026-12-26 make");
  assert.equal(phase("2026-12-29T05:00:00Z"), "2026-12-26 over");
  // Daylight saving: an hour earlier in UTC, and also in the week in which the clock changes.
  assert.equal(phase("2026-07-05T01:30:00Z"), "2026-07-04 ask");
  assert.equal(phase("2026-03-08T02:30:00Z"), "2026-03-07 ask");
  assert.equal(phase("2026-03-09T01:29:00Z"), "2026-03-07 ask");
  assert.equal(phase("2026-03-09T01:30:00Z"), "2026-03-07 make");
  assert.equal(phase("2026-12-27T02:30:00Z", "Mars/Base"), "2026-12-26 ask");
});

test("every half hour of a year belongs to exactly one week, in order", () => {
  let last = "";
  for (let ms = at("2026-01-03T12:00:00Z"); ms < at("2027-01-03T12:00:00Z"); ms += 1_800_000) {
    const { id, phase } = weekAt(settings, NY, ms);
    const now = `${id} ${{ ask: 1, make: 2, over: 3 }[phase]}`;
    assert.ok(now >= last, `${last} then ${now}`);
    assert.equal(new Date(id).getUTCDay(), 6);
    last = now;
  }
});

test("turned on too late in the week, it starts with the next one", () => {
  const since = (iso, now) => weekAt({ ...settings, onSince: at(iso) }, NY, at(now)).isNewEnough;
  assert.equal(since("2026-12-27T15:00:00Z", "2026-12-27T15:30:00Z"), true);
  assert.equal(since("2026-12-28T03:00:00Z", "2026-12-28T03:30:00Z"), false);
  assert.equal(since("2026-12-20T03:00:00Z", "2026-12-28T03:30:00Z"), true);
});

test("the family's devices see numbers only", () => {
  const item = (status) => ({ status, name: "Moon Foam Blaster" });
  const series = { week: "2026-12-26", theme: "Space", isSurprise: false, isOver: false, announced: true, wanted: ["weapon", "loot", "badge", "snack"],
    items: { weapon: item("waiting"), loot: item("left_out"), badge: item("new") } };
  assert.deepEqual(glance(series), { stage: "ready", waiting: 1, trying: 2, leftOut: 1 });
  assert.deepEqual(glance({ ...series, isOver: true }), { stage: "ready", waiting: 1, trying: 0, leftOut: 3 });
  assert.equal(glance({ ...series, isOver: true, items: { weapon: item("approved") } }), null);
});

test("no item costs more than the parent allows, and the choice doesn't change on a second run", () => {
  const seen = new Set();
  for (let week = 0; week < 300; week++) {
    for (const part of PARTS) {
      const shape = shapeOf(part, `HOME/${week}`, 200);
      assert.deepEqual(shape, shapeOf(part, `HOME/${week}`, 200));
      assert.ok(shape.price <= 200, part);
      seen.add(`${part}${shapeOf(part, `HOME/${week}`, 1000).step}`);
    }
  }
  assert.equal(seen.size, PARTS.length * 4);
  assert.equal(shapeOf("loot", "x", 100).price, 100);
});

test("a saved item says the bonus it has, and collectibles promise none", () => {
  for (const part of PARTS) for (let step = 0; step < 4; step++) {
    const form = { pet_gear: "head", furniture: "bed", snack: "joy" }[part] ?? null;
    const item = savedItem("weekly_1", { part, step, form, price: PRICES[part][step], name: "Moon Thing", desc: "It shines." }, "https://x/y.webp", "now");
    const bonus = bonusOf(part, { step, form }, "weekly_1");
    assert.equal(item.statBonusType, bonus?.type);
    assert.equal(item.statBonusLabel, bonus?.label);
    assert.equal(item.craftedBy, undefined, "no maker is made up");
    assert.ok(JSON.stringify(item).length < 900);
  }
  for (const part of ["sticker", "loot", "badge", "trophy", "furniture"]) assert.equal(bonusOf(part, { step: 3, form: null }), null);
});

const drawing = (svg) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">${svg}</svg>`)).webp({ lossless: true }).toBuffer();

test("a good cut-out becomes a square with a margin", async () => {
  const done = await finishPicture(await drawing("<rect x='100' y='50' width='200' height='100' fill='#22aa66'/>"));
  const { data, info } = await sharp(done).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [512, 512, 4]);
  const alpha = (x, y) => data[(y * 512 + x) * 4 + 3];
  assert.equal(alpha(0, 0), 0);
  assert.equal(alpha(256, 495), 0, "the margin below");
  assert.ok(alpha(256, 470) > 200, "it stands on the margin");
  assert.ok(alpha(40, 400) > 200, "as wide as it fits");
});

test("a picture that can't be used is refused", async () => {
  for (const [why, svg] of [
    ["empty", ""],
    ["touches the edge", "<rect x='0' y='50' width='200' height='100' fill='#22aa66'/>"],
    ["not cut out", "<rect width='400' height='300' fill='#22aa66'/>"],
    ["in pieces", "<rect x='20' y='50' width='100' height='100' fill='#22aa66'/><rect x='220' y='50' width='100' height='100' fill='#22aa66'/>"],
    ["dark", "<rect x='100' y='50' width='200' height='100' fill='#200505'/>"],
    ["gray", "<rect x='100' y='50' width='200' height='100' fill='#808080'/>"]
  ]) assert.equal(await finishPicture(await drawing(svg)), null, why);
});

const saying = (text) => ({ models: { generateContent: async () => ({ text }) } });

test("only a clear yes from the check lets a picture through", async () => {
  const picture = await drawing("<rect x='100' y='50' width='200' height='100' fill='#22aa66'/>");
  const good = { shows_it: true, letters: false, people: false, scary: false };
  assert.equal(await looksRight(picture, "a hat", saying(JSON.stringify(good))), true);
  for (const bad of [{ ...good, shows_it: false }, { ...good, letters: true }, { ...good, people: true }, { ...good, scary: true }, { shows_it: true }, "yes"]) {
    assert.equal(await looksRight(picture, "a hat", saying(typeof bad === "string" ? bad : JSON.stringify(bad))), false);
  }
});

test("the picture service: what each answer means", async (t) => {
  const picture = await drawing("<rect x='100' y='50' width='200' height='100' fill='#22aa66'/>");
  const model = "@cf/black-forest-labs/flux-2-klein-4b";
  const good = { dataUri: `data:image/webp;base64,${picture.toString("base64")}`, model, cutout: true };
  const thing = { part: "weapon", form: null, name: "Moon Foam Blaster", idea: "a teal foam blaster" };
  const yes = saying("{\"shows_it\":true,\"letters\":false,\"people\":false,\"scary\":false}");
  const down = { models: { generateContent: async () => { throw Object.assign(new Error("off"), { status: 503 }); } } };
  const ask = async (answer, ai = yes) => {
    t.mock.method(globalThis, "fetch", async () => answer());
    return drawPicture(thing, 7, ai);
  };
  const json = (body, status = 200) => () => new Response(JSON.stringify(body), { status });
  assert.ok("picture" in await ask(json(good)));
  assert.equal((await ask(json({}, 429))).problem, "limit");
  assert.equal((await ask(() => { throw new Error("no network"); })).problem, "offline");
  // Down, or set up wrong: no picture was made, so no try is used up.
  for (const status of [500, 502, 503, 504, 408, 401, 403, 404, 405]) assert.equal((await ask(json({}, status))).problem, "offline", String(status));
  assert.equal((await ask(json({}, 400))).problem, "bad", "this one item was refused");
  assert.equal((await ask(json({ ...good, model: "other" }))).problem, "unchecked");
  assert.equal((await ask(json({ ...good, cutout: false }))).problem, "unchecked");
  const no = saying("{\"shows_it\":false,\"letters\":false,\"people\":false,\"scary\":false}");
  assert.equal((await ask(json(good), no)).problem, "bad");
  assert.equal((await ask(json(good), down)).problem, "unchecked");
});
