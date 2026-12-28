/**
 * Writes the parts of the "Design your hero" faces for the Android app, which draws them by itself:
 *   node scripts/android/export-faces.mjs
 * The Android build can't do this: it runs without npm packages. So the files are checked in, and
 * scratch/verify_android_faces.mjs fails when they no longer match what the web draws.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AVATAR_BACKGROUNDS, AVATAR_STYLES, avatarChoices, heroAvatarDataUrl, loadAvatarStyle } from '../../src/services/heroAvatarMaker.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const FACES_DIR = path.join(root, 'android/feature/profile/src/main/assets/faces');
export const SAMPLES_FILE = path.join(root, 'android/feature/profile/src/test/resources/faces.json');

const svgOf = (url) => Buffer.from(url.split(',')[1], 'base64').toString('utf8');

/** Replaces `from`, which has to be there exactly once. */
function swap(text, from, to, what) {
  const at = text.indexOf(from);
  if (from === '' || at < 0 || text.indexOf(from, at + 1) >= 0) throw new Error(`Can't find the place of ${what}`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/**
 * One style as plain data. `steps` is what the style asks its random numbers for, in order, and `svg` is the
 * picture with `{{names}}` where the chosen parts and colors go.
 */
async function buildStyle({ id, label, credit }) {
  const style = await loadAvatarStyle(id);
  const draw = await import(`../../node_modules/@dicebear/${id}/lib/components/index.js`);
  const defaults = Object.fromEntries(Object.entries(style.schema.properties).map(([key, prop]) => [key, prop.default]));
  const groups = Object.keys(draw);
  const colors = new Proxy({}, { get: (_, name) => `#{{${String(name)}Color}}` });
  const slots = Object.fromEntries(groups.map((group) => [group, { value: () => `{{${group}}}` }]));
  const parts = Object.fromEntries(groups.map((group) => [
    group, Object.fromEntries(defaults[group].map((name) => [name, draw[group][name](slots, colors)]))
  ]));

  // Every list knows its own name, so what the style asks for can be written down.
  const options = Object.fromEntries(Object.entries(defaults).map(([key, value]) => [
    key, Array.isArray(value) ? Object.assign([...value], { key }) : key.endsWith('Probability') ? { key } : value
  ]));
  const drawWith = (chosen, steps = []) => style.create({
    options,
    prng: {
      pick(list) {
        steps.push(list.key.endsWith('Color') ? { color: list.key, values: [...list] } : { part: list.key, values: [...list] });
        return list.key.endsWith('Color') ? `{{${list.key}}}` : chosen[list.key] ?? list[0];
      },
      bool(chance) {
        const part = chance.key.replace('Probability', '');
        steps.push({ maybe: part, percent: defaults[chance.key] });
        return true;
      }
    }
  }).body;

  const steps = [];
  const body = drawWith({}, steps);
  const first = (group) => parts[group][defaults[group][0]].replace(/\{\{(\w+)\}\}/g, (all, name) => (parts[name] ? first(name) : all));
  const inside = new Set(groups.flatMap((group) => Object.values(parts[group]).flatMap((part) => groups.filter((g) => part.includes(`{{${g}}}`)))));
  const outside = groups.filter((group) => !inside.has(group));
  const picture = outside.reduce((text, group) => swap(text, first(group), `{{${group}}}`, `${id} ${group}`), body);

  // Some parts leave no room for others, such as long hair for earrings.
  const hides = {};
  for (const group of outside) {
    for (const name of defaults[group]) {
      const drawn = drawWith({ [group]: name });
      for (const other of outside.filter((g) => g !== group && !drawn.includes(first(g)))) ((hides[other] ??= {})[group] ??= []).push(name);
    }
  }

  // The frame around the body: license, round mask and background.
  const [background] = AVATAR_BACKGROUNDS;
  const whole = svgOf(heroAvatarDataUrl({ style: id, seed: 'frame', background }));
  const back = whole.match(/<rect fill="#[0-9a-f]{6}"[^>]*\/>/)?.[0];
  const start = whole.indexOf(back) + back.length;
  if (!whole.endsWith('</g></svg>')) throw new Error(`${id} has a new frame`);
  const svg = `${swap(whole.slice(0, start), background, '{{background}}', 'the background')}${picture}</g></svg>`;
  return { id, label, credit, steps, hides, parts, svg };
}

/** File name to text, for the app's assets. */
export async function buildFaces() {
  const files = { 'styles.json': JSON.stringify({ styles: AVATAR_STYLES.map(({ id, label, credit }) => ({ id, label, credit })), backgrounds: AVATAR_BACKGROUNDS }) };
  for (const style of AVATAR_STYLES) files[`${style.id}.json`] = JSON.stringify(await buildStyle(style));
  return files;
}

/** Faces as the web draws them, for the app's test. Short sums stand for the long pictures. */
export async function buildSamples() {
  const { createHash } = await import('node:crypto');
  return JSON.stringify(AVATAR_STYLES.flatMap(({ id }) => ['Juniper', 'Otis', 'Zoë 🦖', ''].flatMap((name) => [0, 1, 7, 12].flatMap((roll) =>
    avatarChoices(name, id, roll).map(({ seed, background, url }) => ({
      name, style: id, roll, seed, background, sha256: createHash('sha256').update(url).digest('hex')
    }))
  ))));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fs.mkdirSync(FACES_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(SAMPLES_FILE), { recursive: true });
  for (const [name, text] of Object.entries(await buildFaces())) fs.writeFileSync(path.join(FACES_DIR, name), `${text}\n`);
  fs.writeFileSync(SAMPLES_FILE, `${await buildSamples()}\n`);
}
