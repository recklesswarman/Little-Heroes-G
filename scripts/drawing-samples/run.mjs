// Temporary: draws samples from six made-up drawings through the image Worker, for the owner to look at. 12 pictures.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { STUDIO_KINDS } from './kinds.mjs';
const WORKER = 'https://little-heroes-free-image-api.recklesswarman.workers.dev';
const out = 'drawing-samples-out';
mkdirSync(out, { recursive: true });
for (const [name, { a, b }] of Object.entries(STUDIO_KINDS)) {
  const drawing = `data:image/jpeg;base64,${readFileSync(new URL(`${name}.jpg`, import.meta.url)).toString('base64')}`;
  for (const [key, prompt] of [['a', a], ['b', b]]) {
    const r = await fetch(WORKER, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://little-heroes-quest-8842.web.app' }, body: JSON.stringify({ mode: 'item', prompt, referenceImages: [drawing], seed: 41, model: '@cf/black-forest-labs/flux-2-klein-4b', cutout: true, format: 'base64' }) });
    const text = await r.text();
    if (r.ok) {
      const { dataUri, model, cutout } = JSON.parse(text);
      const [, type, data] = /^data:image\/(\w+);base64,(.+)$/s.exec(dataUri);
      writeFileSync(`${out}/${name}-${key}.${type}`, Buffer.from(data, 'base64'));
      console.log(name, key, model, cutout);
    } else console.log(name, key, r.status, text.slice(0, 300));
    await wait(2500);
  }
}
