// Math Lab: serves the Pi's copies of the PhET sims (shared/phetSims.js) at /phet/ and lists the
// ones it has at GET /api/phet/sims, so the Math Lab opens them from the Pi without the internet.
// Copies are downloaded by scripts/pi/phet-sims.mjs into PHET_DIR (default ~/apps/phet).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { PHET_SIMS, phetFileName } from '../shared/phetSims.js';

export function phetDir(env = process.env) {
  return env.PHET_DIR || path.join(os.homedir(), 'apps', 'phet');
}

/** Ids of the sims this server has a copy of. */
export async function localPhetSims(dir = phetDir()) {
  const checks = await Promise.all(PHET_SIMS.map(async (s) => {
    try {
      const stat = await fs.stat(path.join(dir, phetFileName(s.id)));
      return stat.size > 10000 ? s.id : null;
    } catch {
      return null;
    }
  }));
  return checks.filter(Boolean);
}

export function mountPhet(app, { dir = phetDir() } = {}) {
  app.get('/api/phet/sims', async (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.json({ local: await localPhetSims(dir) });
  });
  app.use('/phet', express.static(dir, { maxAge: '7d', index: false, dotfiles: 'deny' }));
}
