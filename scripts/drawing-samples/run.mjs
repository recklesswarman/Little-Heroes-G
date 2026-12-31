// Temporary: 6 pictures from made-up drawings through the image Worker, to see if a sentence keeps extra feet away.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { buildStudioDrawingPrompt } from '../../server/studioService.js';
const WORKER = 'https://little-heroes-free-image-api.recklesswarman.workers.dev';
const out = 'drawing-samples-out';
mkdirSync(out, { recursive: true });
const MARK = 'do not correct or add anything. ';
const SENTENCES = {
  c: `${MARK}Count the arms, legs and feet in the drawing: the toy has exactly those and no others. `,
  d: `${MARK}Every part of the drawing appears once, where it was drawn, and where the drawing shows empty paper the toy has nothing. `
};
const ASKED = [['hat', 'c', 41], ['hat', 'c', 42], ['hat', 'd', 41], ['hat', 'd', 42], ['purple', 'd', 41], ['germ', 'c', 41]];
const WHAT = { hat: { kind: 'pet_gear' }, purple: { kind: 'pet_toy', idea: 'a stripy toy buddy' }, germ: { kind: 'villain' } };
for (const [name, key, seed] of ASKED) {
  const plain = buildStudioDrawingPrompt(WHAT[name]);
  if (!plain.includes(MARK)) throw new Error('The prompt has changed');
  const prompt = plain.replace(MARK, SENTENCES[key]);
  const drawing = `data:image/jpeg;base64,${readFileSync(new URL(`${name}.jpg`, import.meta.url)).toString('base64')}`;
  const r = await fetch(WORKER, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://little-heroes-quest-8842.web.app' }, body: JSON.stringify({ mode: 'item', prompt, referenceImages: [drawing], seed, model: '@cf/black-forest-labs/flux-2-klein-4b', cutout: true, format: 'base64' }) });
  const text = await r.text();
  if (r.ok) {
    const { dataUri, model, cutout } = JSON.parse(text);
    const [, type, data] = /^data:image\/(\w+);base64,(.+)$/s.exec(dataUri);
    writeFileSync(`${out}/${name}-${key}-${seed}.${type}`, Buffer.from(data, 'base64'));
    console.log(name, key, seed, model, cutout);
  } else console.log(name, key, seed, r.status, text.slice(0, 300));
  await wait(2500);
}
