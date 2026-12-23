// The header build badge shows the real build id and is reachable on phones and tablets too.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getBuildLabel } from '../src/components/TopHeader.js';

let failures = 0;
async function test(name, fn) { try { await fn(); console.log(`  ✅ ${name}`); } catch (e) { failures++; console.error(`  ❌ ${name}\n     ${e.message}`); } }

console.log('🧪 Header build badge');

await test('the label is a plain-language version string without raw commit SHAs', () => {
  assert.equal(getBuildLabel('v1.0.0-6f8c88f'), 'Version 1.0.0');
  assert.equal(getBuildLabel('v3.19.1-battle-audit-fixes-20261120'), 'Version 3.19.1');
  assert.equal(getBuildLabel('6f8c88f'), 'Current version');
  assert.equal(getBuildLabel(''), 'Current version');
  assert.ok(!/[<>"'()]/.test(getBuildLabel('<img src=x onerror=alert(1)>')));
});
await test('the kid header no longer exposes the raw build SHA cache-purge button', () => {
  const src = fs.readFileSync(new URL('../src/components/TopHeader.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('id="header-version-btn"'), 'header-version-btn must not render in TopHeader');
  assert.ok(!src.includes('forceAppHardRefresh'), 'TopHeader must not invoke forceAppHardRefresh');
});
await test('parents get the build and a "Reload latest" button in the parent portal settings', () => {
  // The Safety & Sliders tab markup lives in SettingsTabPanel.js.
  const src = ['../src/views/ParentPortalView.js', '../src/views/SettingsTabPanel.js']
    .map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  assert.ok(src.includes('parent-reload-latest-btn') && src.includes('getBuildLabel()'));
  assert.ok(/getElementById\('parent-reload-latest-btn'\)\?\.addEventListener\('click'/.test(src));
  assert.ok(src.includes('forceAppHardRefresh'));
});

if (failures) { console.error(`\n❌ ${failures} badge check(s) failed`); process.exit(1); }
console.log('\n✅ All build badge checks passed');
process.exit(0);
