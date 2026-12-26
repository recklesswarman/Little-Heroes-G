/**
 * Automated user-copy hygiene guard and unit tests for src/utils/userCopy.js.
 * Fails if banned engineering jargon, AI model names, RFC citations, server paths,
 * hardcoded personal LAN IPs, or competing currency labels appear in user-facing
 * UI modules under src/views/, src/components/, or src/arcade/.
 */
import './setup_mock_env.js';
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
  DEFAULT_COMPANION_NAME,
  DEFAULT_COMPANION_EMOJI,
  formatCoins,
  formatWeekLabel,
  formatItemCategory,
  formatCompanionPossessive,
  getCompanionCopy,
  formatCompanionBedtimeFallback
} from '../src/utils/userCopy.js';
import { getCompanionGreeting } from '../src/utils/companionGreeting.js';
import { PETS_DATABASE } from '../src/data/petsData.js';
import { MOVEMENT_ROUTINES } from '../src/data/movementRoutinesData.js';
import { getHabitCoinsDisplay } from '../src/components/TopHeader.js';
import { walletFacade } from '../src/services/ledgerFacade.js';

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

test('getHabitCoinsDisplay reads legacy coins, authoritative wallet balances, and loading fallback', () => {
  const origIsLegacy = walletFacade.isLegacyLedger;
  const origBalanceOf = walletFacade.balanceOf;
  try {
    walletFacade.isLegacyLedger = () => true;
    assert.equal(getHabitCoinsDisplay({ id: 'h1', coins: 1250 }), '1,250');
    assert.equal(getHabitCoinsDisplay({ id: 'h1', coins: 0 }), '0');
    assert.equal(getHabitCoinsDisplay(null), '0');

    walletFacade.isLegacyLedger = () => false;
    walletFacade.balanceOf = () => 2450;
    assert.equal(getHabitCoinsDisplay({ id: 'h1', coins: 10 }), '2,450');

    walletFacade.balanceOf = () => null;
    assert.equal(getHabitCoinsDisplay({ id: 'h1', coins: 10 }), '…');
  } finally {
    walletFacade.isLegacyLedger = origIsLegacy;
    walletFacade.balanceOf = origBalanceOf;
  }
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

test('getCompanionCopy normalizes catalog pets, possessive grammar, custom pets, and fallbacks', () => {
  const rex = getCompanionCopy({ id: '1', name: 'Rex the T-Rex', shortName: 'Rex', emoji: '🦖' });
  assert.deepEqual(rex, {
    shortName: 'Rex',
    fullName: 'Rex the T-Rex',
    emoji: '🦖',
    possessive: "Rex's",
    shortNameHtml: 'Rex',
    fullNameHtml: 'Rex the T-Rex',
    emojiHtml: '🦖',
    possessiveHtml: "Rex's"
  });

  const sparky = getCompanionCopy({ id: '9', name: 'Sparky the Dragon', shortName: 'Sparky', emoji: '🐉' });
  assert.equal(sparky.shortName, 'Sparky');
  assert.equal(sparky.fullName, 'Sparky the Dragon');
  assert.equal(sparky.emoji, '🐉');
  assert.equal(sparky.possessive, "Sparky's");
  assert.equal(sparky.possessiveHtml, "Sparky's");

  // Possessive grammar for names ending in "s"
  const cosmos = getCompanionCopy({ id: '12', name: 'Cosmos the Star Dragon', shortName: 'Cosmos', emoji: '🌌' });
  assert.equal(cosmos.possessive, "Cosmos'");
  assert.equal(cosmos.possessiveHtml, "Cosmos'");
  assert.equal(formatCompanionPossessive('Atlas'), "Atlas'");
  assert.equal(formatCompanionPossessive('Bess'), "Bess'");

  // Catalog-style name without explicit shortName derives shortName cleanly
  const derived = getCompanionCopy({ name: 'Pebble the Triceratops', emoji: '🦕' });
  assert.equal(derived.shortName, 'Pebble');
  assert.equal(derived.fullName, 'Pebble the Triceratops');

  // Parent Studio custom pet with HTML-special characters escapes *Html fields while keeping plain fields unescaped
  const custom = getCompanionCopy({
    id: 'custom_1',
    name: '<script>alert("hi")</script> & \'Bud\'',
    emoji: '<🦖>'
  });
  assert.equal(custom.shortName, '<script>alert("hi")</script> & \'Bud\'');
  assert.equal(custom.shortNameHtml, '&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt; &amp; &#39;Bud&#39;');
  assert.equal(custom.fullNameHtml, '&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt; &amp; &#39;Bud&#39;');
  assert.equal(custom.emojiHtml, '&lt;🦖&gt;');
  assert.equal(custom.possessiveHtml, '&lt;script&gt;alert(&quot;hi&quot;)&lt;/script&gt; &amp; &#39;Bud&#39;\'s');
  assert.ok(!custom.shortNameHtml.includes('<script>'), 'HTML output must escape script tags');

  // Null / undefined / empty fallback
  for (const empty of [null, undefined, {}, { name: '   ', emoji: '' }]) {
    const fallback = getCompanionCopy(empty);
    assert.equal(fallback.shortName, DEFAULT_COMPANION_NAME);
    assert.equal(fallback.fullName, DEFAULT_COMPANION_NAME);
    assert.equal(fallback.emoji, DEFAULT_COMPANION_EMOJI);
    assert.equal(fallback.possessive, "Your companion's");
    assert.equal(fallback.shortNameHtml, DEFAULT_COMPANION_NAME);
  }
});

test('getCompanionGreeting resolves all 24 built-in pets, custom pets, and fallbacks without leaking Rex', () => {
  const userCopySrc = fs.readFileSync(path.join(repoRoot, 'src/utils/userCopy.js'), 'utf8');
  const companionDisplaySrc = fs.readFileSync(path.join(repoRoot, 'src/components/companionDisplay.js'), 'utf8');
  assert.ok(!/petPersonas\.js/.test(userCopySrc), 'src/utils/userCopy.js must not import shared/petPersonas.js');
  assert.ok(!/petPersonas\.js|getCompanionGreeting/.test(companionDisplaySrc), 'src/components/companionDisplay.js must not re-export getCompanionGreeting or import shared/petPersonas.js');

  // ID '1' (Rex) vs ID '2' (Raptor) must each speak their own persona greeting
  const rexGreeting = getCompanionGreeting('1');
  const raptorGreeting = getCompanionGreeting('2');
  assert.ok(rexGreeting.includes('Rex'), `expected Rex greeting for ID 1, got: ${rexGreeting}`);
  assert.ok(raptorGreeting.includes('Raptor'), `expected Raptor greeting for ID 2, got: ${raptorGreeting}`);
  assert.ok(!/\bRex\b/.test(raptorGreeting), `Raptor greeting must never mention Rex: ${raptorGreeting}`);

  // All 24 built-in catalog companions resolve a non-empty greeting mentioning their own name (and non-Rex pets never mention Rex)
  for (const pet of PETS_DATABASE) {
    const greeting = getCompanionGreeting(pet);
    assert.ok(typeof greeting === 'string' && greeting.length > 5, `expected greeting for built-in pet ${pet.id}`);
    if (String(pet.id) !== '1') {
      assert.ok(!/\bRex\b/.test(greeting), `built-in pet ${pet.id} (${pet.name}) greeting must not mention Rex: ${greeting}`);
    }
  }

  // Custom Parent Studio pet with explicit greeting
  const customWithLine = getCompanionGreeting({
    id: 'parent_pet_1',
    isCustom: true,
    name: 'Sparky the Star Dragon',
    shortName: 'Sparky',
    greeting: 'Boom! Sparky is ready to soar!'
  });
  assert.equal(customWithLine, 'Boom! Sparky is ready to soar!');

  // Custom Parent Studio pet with customVoiceLines
  const customWithVoiceLines = getCompanionGreeting({
    id: 'parent_pet_2',
    isCustom: true,
    name: 'Comet',
    customVoiceLines: ['Zoom! Comet reporting for duty!']
  });
  assert.equal(customWithVoiceLines, 'Zoom! Comet reporting for duty!');

  // Custom Parent Studio pet without custom greeting uses friendly default built from getCompanionCopy
  const customNoLine = getCompanionGreeting({
    id: 'parent_pet_3',
    isCustom: true,
    name: 'Bubbles the Otter'
  });
  assert.ok(customNoLine.includes('Bubbles'), `expected custom pet greeting to mention Bubbles, got: ${customNoLine}`);
  assert.ok(!/\bRex\b/.test(customNoLine), `custom pet greeting must not leak Rex: ${customNoLine}`);

  // Null fallback
  const fallbackGreeting = getCompanionGreeting(null);
  assert.ok(fallbackGreeting.includes('Little Hero') && !/\bRex\b/.test(fallbackGreeting));

  // Bedtime fallback uses active companion name and emoji
  const raptorBedtime = formatCompanionBedtimeFallback({ id: '2', name: 'Raptor the Velociraptor', shortName: 'Raptor', emoji: '🦎' });
  assert.equal(raptorBedtime, 'Raptor says: Time to get cozy for sleep! 🦎🌙');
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
  { name: 'Raw uppercase category interpolation (3D GEAR)', regex: /Use My New 3D \$\{/i },
  { name: 'Security protocol jargon (WebAuthn)', regex: /\bWebAuthn\b/i },
  { name: 'Internal architecture jargon (Cloud ledger mode / Legacy mode)', regex: /\b(Cloud\s+ledger\s+mode|Legacy\s+mode)\b/i },
  { name: 'Network protocol jargon (Plain HTTP / HTTPS required)', regex: /\b(Plain\s+HTTP|HTTPS\s+required)\b/i },
  { name: 'Internal companion check-in jargon (Proactive Check-In)', regex: /\bProactive\s+Check-In\b/ },
  { name: 'Internal screen-time lock jargon (Screen Time Curfew / Lock Active)', regex: /\bScreen\s+Time\s+Curfew\s*\/\s*Lock\s+Active\b/i },
  { name: 'Hardcoded quest return label (RETURN TO WORLD MAP (QUEST 7))', regex: /RETURN\s+TO\s+WORLD\s+MAP\s*\(QUEST\s*7\)/i }
];

test('security and kid-banner jargon rules reject internal copy and hardcoded quest return labels', () => {
  const samples = [
    'Server-verified WebAuthn passkey',
    'Cloud ledger mode is required for passkeys',
    'Legacy mode',
    'Plain HTTP device detected',
    'HTTPS required',
    'Rex Proactive Check-In',
    'Screen Time Curfew / Lock Active',
    'RETURN TO WORLD MAP (QUEST 7)'
  ];
  for (const sample of samples) {
    const matched = BANNED_PATTERNS.some((rule) => rule.regex.test(sample));
    assert.ok(matched, `expected banned security jargon sample to be rejected: "${sample}"`);
  }
});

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

// Intentional brand, parent voice-engine, pre-onboarding, wall-display, and
// non-kid-copy fallback files that are explicitly permitted to mention "Rex".
const HARDCODED_REX_ALLOWLIST = new Set([
  // Intentional brand & parent voice-engine settings
  'src/views/SettingsTabPanel.js',
  'src/views/ParentPortalView.js',
  'src/views/ParentStudioView.js',
  'src/views/StoryControlsPanel.js',
  'src/components/LandingAuthModal.js',
  'src/components/welcomeAuthShell.js',
  'src/components/LiveRexWidget.js',
  'src/components/liveRexShell.js',
  'src/components/modalRegistry.js',
  // Pet catalog selection preview & default object fallbacks
  'src/components/PetSanctuaryCanvas.js',
  'src/components/TopHeader.js',
  'src/arcade/BaseArcadeGame.js',
  // Remaining non-migrated screens
  'src/views/BattleView.js'
]);

// Intentional brand, parent settings, pre-onboarding mascot, and remaining
// non-migrated screens that are explicitly permitted to contain literal dino emojis.
const HARDCODED_DINO_EMOJI_ALLOWLIST = new Set([
  // Intentional brand, parent settings, mascot, and default object fallbacks
  'src/views/ParentStudioView.js',
  'src/views/ParentPortalView.js',
  'src/views/SettingsTabPanel.js',
  'src/components/LandingAuthModal.js',
  'src/components/welcomeAuthShell.js',
  'src/components/LiveRexWidget.js',
  'src/components/PreviewOverlay.js',
  'src/arcade/BaseArcadeGame.js',
  // Remaining non-migrated screens
  'src/views/BattleView.js',
  'src/views/BedtimeStoryView.js',
  'src/views/DancePartyView.js',
  'src/views/DinoWorkoutView.js',
  'src/views/FridgeDisplayView.js',
  'src/views/HeroHQView.js',
  'src/views/PetSanctuaryView.js',
  'src/views/viewRegistry.js',
  'src/components/Dance3DViewer.js',
  'src/components/GiftCrateModal.js',
  'src/components/WorkoutHeroDuoCanvas.js'
]);

const HARDCODED_REX_REGEX = /\bRex(?:'s)?\b/;
const HARDCODED_DINO_EMOJI_REGEX = /🦖|🦕/;

export function findHardcodedRexViolations(source, relPath) {
  const normalizedPath = String(relPath || '').replace(/\\/g, '/');
  if (HARDCODED_REX_ALLOWLIST.has(normalizedPath)) return [];
  const stripped = stripCommentsPreserveLines(source);
  const lines = stripped.split('\n');
  const violations = [];
  lines.forEach((line, idx) => {
    const match = HARDCODED_REX_REGEX.exec(line);
    if (match) {
      violations.push(`${normalizedPath}:${idx + 1} [Hardcoded Rex companion copy] matched "${match[0]}" (use getCompanionCopy / getCompanionGreeting)`);
    }
  });
  return violations;
}

export function findHardcodedDinoEmojiViolations(source, relPath) {
  const normalizedPath = String(relPath || '').replace(/\\/g, '/');
  if (HARDCODED_DINO_EMOJI_ALLOWLIST.has(normalizedPath)) return [];
  const stripped = stripCommentsPreserveLines(source);
  const lines = stripped.split('\n');
  const violations = [];
  lines.forEach((line, idx) => {
    const match = HARDCODED_DINO_EMOJI_REGEX.exec(line);
    if (match) {
      violations.push(`${normalizedPath}:${idx + 1} [Hardcoded dino emoji] matched "${match[0]}" (use renderCompanionBadgeHtml or companion.emojiHtml)`);
    }
  });
  return violations;
}

function listCompanionHygieneTargetFiles() {
  const dirs = ['src/views', 'src/components', 'src/arcade', 'src/voiceLab'].map((d) => path.join(repoRoot, d));
  const files = dirs.flatMap(listJsFiles);
  const voiceLabHtml = path.join(repoRoot, 'voice-lab.html');
  if (fs.existsSync(voiceLabHtml)) {
    files.push(voiceLabHtml);
  }
  return files;
}

test('hardcoded Rex and dino emoji lint guards catch injected leaks in non-allowlisted modules and permit allowlisted files', () => {
  const injected = findHardcodedRexViolations(
    'export function render() { return `<button>Feed Rex (3)</button>`; }',
    'src/views/ShopView.js'
  );
  assert.equal(injected.length, 1, 'expected hardcoded Rex in ShopView.js to be flagged');
  assert.ok(injected[0].includes('src/views/ShopView.js:1'), 'expected accurate file and line citation');

  // Migrated files are no longer allowlisted
  for (const migratedPath of [
    'src/components/OnboardingWizardModal.js',
    'src/components/PetSelectionModal.js',
    'src/arcade/ArcadeModal.js',
    'src/voiceLab/main.js',
    'voice-lab.html'
  ]) {
    const rexHits = findHardcodedRexViolations('const label = "Talk to Rex";', migratedPath);
    assert.equal(rexHits.length, 1, `expected hardcoded Rex in ${migratedPath} to be flagged`);
    const dinoHits = findHardcodedDinoEmojiViolations('const icon = "🦖";', migratedPath);
    assert.equal(dinoHits.length, 1, `expected hardcoded dino emoji in ${migratedPath} to be flagged`);
  }

  const brontoHit = findHardcodedDinoEmojiViolations('const badge = "🦕";', 'src/views/DashboardView.js');
  assert.equal(brontoHit.length, 1, 'expected 🦕 in DashboardView.js to be flagged');

  const allowed = findHardcodedRexViolations(
    'export function render() { return `<h3>Rex AI Companion Voice Persona</h3>`; }',
    'src/views/SettingsTabPanel.js'
  );
  assert.deepEqual(allowed, [], 'expected allowlisted SettingsTabPanel.js to pass');

  const allowedDino = findHardcodedDinoEmojiViolations(
    'const mascot = "🦖";',
    'src/components/LandingAuthModal.js'
  );
  assert.deepEqual(allowedDino, [], 'expected allowlisted LandingAuthModal.js dino emoji to pass');

  const commentOnly = findHardcodedRexViolations(
    '// Rex comment only\n/* Rex block comment */\n<!-- Rex HTML comment -->\nconst x = 1;',
    'src/views/ShopView.js'
  );
  assert.deepEqual(commentOnly, [], 'expected comments mentioning Rex to be ignored');

  const dinoCommentOnly = findHardcodedDinoEmojiViolations(
    '// 🦖 comment only\n/* 🦕 block comment */\n<!-- 🦖 HTML comment -->\nconst x = 1;',
    'src/views/ShopView.js'
  );
  assert.deepEqual(dinoCommentOnly, [], 'expected comments mentioning dino emojis to be ignored');
});

test('zero hardcoded Rex companion copy in non-allowlisted kid-facing UI modules', () => {
  const files = listCompanionHygieneTargetFiles();
  assert.ok(files.length > 0, 'expected UI source files to scan');

  const violations = [];
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const relPath = path.relative(repoRoot, file);
    violations.push(...findHardcodedRexViolations(raw, relPath));
  }

  assert.deepEqual(
    violations,
    [],
    `Found ${violations.length} hardcoded Rex companion copy violation(s):\n  - ${violations.join('\n  - ')}`
  );
});

test('zero hardcoded dino emojis in non-allowlisted kid-facing UI modules', () => {
  const files = listCompanionHygieneTargetFiles();
  assert.ok(files.length > 0, 'expected UI source files to scan');

  const violations = [];
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8');
    const relPath = path.relative(repoRoot, file);
    violations.push(...findHardcodedDinoEmojiViolations(raw, relPath));
  }

  assert.deepEqual(
    violations,
    [],
    `Found ${violations.length} hardcoded dino emoji violation(s):\n  - ${violations.join('\n  - ')}`
  );
});

if (failures > 0) {
  console.error(`\n❌ ${failures} user copy hygiene check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All user copy hygiene checks passed!');
process.exit(0);
