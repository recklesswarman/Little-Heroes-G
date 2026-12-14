#!/usr/bin/env node
// Run by the `prepare` script on every `npm ci` / `npm install` at the repository root.
// Installs the Husky pre-commit hook (.husky/pre-commit) on a developer's checkout only.
// It does nothing, and never fails the install, when:
//   - running in CI (GitHub Actions sets CI=true), so bot commits in workflows don't run the hook;
//   - HUSKY=0 is set;
//   - there is no .git (Firebase App Hosting's Cloud Build, Docker builds, source archives);
//   - husky isn't installed (`npm ci --omit=dev` or NODE_ENV=production installs).
import { existsSync } from 'node:fs';

if (process.env.CI || process.env.HUSKY === '0' || !existsSync('.git')) process.exit(0);

try {
  const { default: husky } = await import('husky');
  const message = husky();
  if (message) console.log(`husky: ${message}`);
} catch (err) {
  console.log(`Skipping Git hook install: ${err?.message || err}`);
}
