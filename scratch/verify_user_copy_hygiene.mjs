/**
 * Automated user-copy hygiene guard and unit tests for src/utils/userCopy.js.
 * Fails if banned engineering jargon, AI model names, RFC citations, server paths,
 * hardcoded personal LAN IPs, or competing currency labels appear in user-facing
 * UI modules under src/views/, src/components/, or src/arcade/.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURRENCY,
  HABIT_COINS,
  COINS,
  GOLD_POINTS,
  PET_SPARKS,
  formatCoins,
  formatWeekLabel,
  formatItemCategory
} from '../src/utils/userCopy.js';
import { MOVEMENT_ROUTINES } from '../src/data/movementRoutinesData.js';
import { getNetGuardConfig } from '../server/netGuardService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

let failures = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('\n🧹 User Copy Registry & Terminology Lint Guard');

test('userCopy exports canonical currency labels and formatCoins helper', () => {
  assert.equal(HABIT_COINS, 'Habit Coins');
  assert.equal(COINS, 'Coins');
  assert.equal(GOLD_POINTS, 'Gold Points');
  assert.equal(PET_SPARKS, 'Pet Sparks');
  assert.deepEqual(CURRENCY, {
    HABIT_COINS: 'Habit Coins',
    COINS: 'Coins',
    GOLD_POINTS: 'Gold Points',
    PET_SPARKS: 'Pet Sparks'
  });
  assert.equal(formatCoins(40), '40 Coins');
  assert.equal(formatCoins(40, { sign: true }), '+40 Coins');
  assert.equal(formatCoins(1250, { long: true }), '1,250 Habit Coins');
});

test('formatWeekLabel converts ISO week keys into friendly dates', () => {
  assert.equal(formatWeekLabel('2026-W50'), 'Week of Dec 7');
  assert.equal(formatWeekLabel('2026-W01'), 'Week of Dec 29');
  assert.equal(formatWeekLabel(''), 'This Week');
  assert.equal(formatWeekLabel(null), 'This Week');
  assert.equal(formatWeekLabel('2026-W99'), 'This Week');
});

test('formatItemCategory converts internal slugs into kid-friendly labels', () => {
  assert.equal(formatItemCategory('gear'), 'Pet Gear');
  assert.equal(formatItemCategory('GEAR'), 'Pet Gear');
  assert.equal(formatItemCategory('furniture'), 'HQ Furniture');
  assert.equal(formatItemCategory('toy'), 'Pet Toy');
  assert.equal(formatItemCategory('boss'), 'Quest Boss');
  assert.equal(formatItemCategory('hat_pack'), 'Hat Pack');
  assert.equal(formatItemCategory(''), 'Reward');
});

test('movement routines provide playful kidDesc while preserving pediatricDesc for parents', () => {
  assert.ok(MOVEMENT_ROUTINES.length >= 4, 'expected at least 4 movement routines');
  const clinicalTerms = /\b(vestibular|proprioceptive|parasympathetic|vagal|inhibitory|neural pathways)\b/i;
  for (const routine of MOVEMENT_ROUTINES) {
    assert.ok(typeof routine.kidDesc === 'string' && routine.kidDesc.trim().length > 10, `${routine.id} must have kidDesc`);
    assert.ok(!clinicalTerms.test(routine.kidDesc), `${routine.id} kidDesc must not contain clinical jargon: "${routine.kidDesc}"`);
    assert.ok(typeof routine.pediatricDesc === 'string' && routine.pediatricDesc.trim().length > 10, `${routine.id} must keep pediatricDesc for Parent tip`);
  }
});

test('netGuardService exposes optional dnsServerIp from env', () => {
  assert.equal(getNetGuardConfig({}).dnsServerIp, '');
  assert.equal(getNetGuardConfig({ NETGUARD_DNS_IP: '10.0.0.5' }).dnsServerIp, '10.0.0.5');
  assert.equal(getNetGuardConfig({ PIHOLE_DNS_IP: '192.168.50.2' }).dnsServerIp, '192.168.50.2');
});

/**
 * Strips JS comments and HTML comments while preserving line counts so reported line numbers stay accurate.
 */
function stripCommentsPreserveLines(source) {
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  return source
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(^|[^:\\])\/\/[^\n]*/g, (m, prefix) => prefix + ' '.repeat(m.length - prefix.length));
}

function listJsFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listJsFiles(full));
    } else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const BANNED_PATTERNS = [
  { name: 'Competing currency label (Habit/Hero/Explorer Tokens)', regex: /\b(Habit|Hero|Explorer)\s+Tokens\b/i },
  { name: 'Competing currency label (Tokens in UI copy)', regex: /(\+\s*\$\{[^}]+\}\s*Tokens\b|\b\d+\s+Tokens\b|>\s*Tokens\b|\bTokens\s*\(?🪙|\bBonus\s+Tokens\b|\bExtra\s+Tokens\b|\bPrice\s+in\s+Tokens\b|\bStarting\s+Tokens\b|\bToken\s+Payouts\b|\bHabit\s+Token\b)/i },
  { name: 'Subagent jargon', regex: /\b(Subagent\s+Powered|companion\s+subagent)\b/i },
  { name: 'AI model name (Gemini)', regex: /\b(Gemini\s+\d+(\.\d+)?|Gemini\s+Grounded|Gemini\s+Live\s+API|Gemini\s+AI|Rex\s*&\s*Gemini)\b/i },
  { name: 'Environment variable name', regex: /\b(GEMINI_API_KEY|MEALS_API_TOKEN|HOUSEHOLD_CODES)\b/ },
  { name: 'OAuth RFC citation or Sliding Window jargon', regex: /\b(RFC\s+6749|Sliding\s+Window)\b/i },
  { name: 'Pi-hole infrastructure name', regex: /\bPi-hole\b/i },
  { name: 'Hardcoded personal LAN IP', regex: /\b192\.168\.1\.163\b/ },
  { name: 'Internal server file path or API path', regex: /(~\/apps\/|little-heroes\.env|\/api\/meals\/v1)/i },
  { name: 'Raw uppercase category interpolation (3D GEAR)', regex: /Use My New 3D \$\{/i }
];

test('zero banned internal terms or competing currency labels in src/views/, src/components/, and src/arcade/', () => {
  const dirs = ['src/views', 'src/components', 'src/arcade'].map((d) => path.join(repoRoot, d));
  const files = dirs.flatMap(listJsFiles);
  assert.ok(files.length > 0, 'expected UI source files to scan');

  const violations = [];
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const stripped = stripCommentsPreserveLines(raw);
    const lines = stripped.split('\n');
    const relPath = path.relative(repoRoot, file);

    lines.forEach((line, idx) => {
      for (const rule of BANNED_PATTERNS) {
        const match = rule.regex.exec(line);
        if (match) {
          violations.push(`${relPath}:${idx + 1} [${rule.name}] matched "${match[0]}"`);
        }
      }
    });
  }

  assert.deepEqual(
    violations,
    [],
    `Found ${violations.length} copy-hygiene violation(s):\n  - ${violations.join('\n  - ')}`
  );
});

if (failures > 0) {
  console.error(`\n❌ ${failures} user copy hygiene check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All user copy hygiene checks passed!');
