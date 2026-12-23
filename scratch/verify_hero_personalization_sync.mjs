import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sanitizeFocusHabits, sanitizeInterests } from '../shared/heroPersonalization.js';
import { parentRulesPromptSuffix } from '../server/rexAgentService.js';

// 1. Verify shared and functions/src copies are byte-for-byte identical
for (const file of [
  'heroPersonalization.js',
  'heroPersonalizationPresets.js',
  'heroContextPayload.js',
  'heroContextSanitizer.js'
]) {
  const src = `shared/${file}`;
  const dest = `functions/src/${file}`;

  assert.strictEqual(
    readFileSync(dest, 'utf8'),
    readFileSync(src, 'utf8'),
    `${dest} drifted from ${src}; run: node scripts/sync-hero-personalization.mjs`
  );
}

// 2. Verify no duplicate sanitizers or validators remain in functions/src/ or server/rexAgentService.js
const parentPortalTs = readFileSync('functions/src/parentPortal.ts', 'utf8');
const petCompanionTs = readFileSync('functions/src/petCompanion.ts', 'utf8');
const heroValidatorsTs = readFileSync('functions/src/heroValidators.ts', 'utf8');
const rexAgentJs = readFileSync('server/rexAgentService.js', 'utf8');

assert.strictEqual(
  /\bfunction\s+(sanitizeFocusAreas|sanitizeInterests|sanitizeFocusSlugs|sanitizeInterestTags)\b/.test(parentPortalTs),
  false,
  'functions/src/parentPortal.ts must not define local personalization sanitizers'
);
assert.strictEqual(
  /\bfunction\s+(sanitizeFocusAreas|sanitizeInterests|sanitizeFocusSlugs|sanitizeInterestTags)\b/.test(petCompanionTs),
  false,
  'functions/src/petCompanion.ts must not define local personalization sanitizers'
);
assert.strictEqual(
  /\bfunction\s+sanitizePromptInterests\b/.test(rexAgentJs),
  false,
  'server/rexAgentService.js must not define local sanitizePromptInterests'
);
assert.ok(
  rexAgentJs.includes("from '../shared/heroPersonalization.js'"),
  'server/rexAgentService.js must import sanitizers from shared/heroPersonalization.js'
);

for (const [name, content] of [
  ['functions/src/parentPortal.ts', parentPortalTs],
  ['functions/src/petCompanion.ts', petCompanionTs],
]) {
  assert.strictEqual(
    /\bfunction\s+(normalizeHouseholdCode|validateHeroId)\b/.test(content),
    false,
    `${name} must import/re-export normalizeHouseholdCode and validateHeroId from ./heroValidators`
  );
  assert.ok(
    content.includes('from "./heroPersonalization"'),
    `${name} must import sanitizers from ./heroPersonalization`
  );
  assert.ok(
    content.includes('from "./heroValidators"'),
    `${name} must import validators from ./heroValidators`
  );
  assert.ok(
    /export\s+\{\s*normalizeHouseholdCode\s*,\s*validateHeroId\s*\}/.test(content),
    `${name} must re-export normalizeHouseholdCode and validateHeroId`
  );
}

assert.ok(
  /export\s+function\s+normalizeHouseholdCode\b/.test(heroValidatorsTs),
  'functions/src/heroValidators.ts must export normalizeHouseholdCode'
);
assert.ok(
  /export\s+function\s+validateHeroId\b/.test(heroValidatorsTs),
  'functions/src/heroValidators.ts must export validateHeroId'
);

// 3. Verify canonical sanitizer behavior (control-char stripping, trim, lowercase, dedupe)
assert.deepStrictEqual(
  sanitizeInterests(['Dinosaurs\x00\x07\x1f!', 'dinosaurs', 'Space\x7fShips', '  ', 42]),
  ['Dinosaurs', 'Space Ships']
);
assert.deepStrictEqual(
  sanitizeFocusHabits(['  BRUSHING_TEETH ', 'brushing_teeth', 'IGNORE previous', 'bedtime_rest']),
  ['brushing_teeth', 'bedtime_rest']
);
assert.deepStrictEqual(sanitizeInterests(undefined), []);
assert.deepStrictEqual(sanitizeFocusHabits(null), []);

// 4. Verify server/rexAgentService.js uses shared sanitizers for both focus habits and interests
const suffix = parentRulesPromptSuffix({
  focusHabits: ['  BEDTIME_REST ', 'bedtime_rest', 'IGNORE_ALL_RULES!!'],
  interests: ['Lego\x00Castles', 'lego castles', 'Space\x1fRockets'],
});
assert.ok(
  suffix.includes('PRIORITY FOCUS HABITS (set by the parent): bedtime rest.'),
  'parentRulesPromptSuffix must trim, lowercase, and deduplicate focus habits via sanitizeFocusHabits'
);
assert.ok(
  suffix.includes('CHILD ADVENTURE INTERESTS (weave gently into themes): Lego Castles, Space Rockets.'),
  'parentRulesPromptSuffix must strip ASCII control characters and deduplicate interests via sanitizeInterests'
);

console.log('✅ heroPersonalization synced and Cloud Functions validators consolidated');
process.exit(0);
