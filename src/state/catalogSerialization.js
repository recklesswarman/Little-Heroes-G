import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import { PROFILE_THEMES } from '../data/profileThemesData.js';
import { generate3DIcon } from '../utils/graphicsGenerator.js';

/**
 * Canonical default real-life rewards with generated inline SVG data URIs.
 * Persisted payloads omit unmodified default image strings (~9.3 KiB) and
 * reattach them during loadState() / reconcileCatalogsAndHeroFields().
 */
export const DEFAULT_REAL_LIFE_REWARDS = [
  {
    id: 'screen_time_30',
    title: '30 Mins Screen Time',
    costPoints: 50,
    category: 'Experience',
    image: generate3DIcon('tv', 'blue', 'Screen Time'),
    desc: 'Trade points for 30 minutes of tablet or video game time.'
  },
  {
    id: 'movie_night_choice',
    title: 'Friday Movie Night Choice',
    costPoints: 100,
    category: 'Experience',
    image: generate3DIcon('movie', 'yellow', 'Movie Night'),
    desc: 'You get to pick the family movie and have popcorn this Friday!'
  },
  {
    id: 'park_trip',
    title: 'Adventure Park Outing',
    costPoints: 120,
    category: 'Outing',
    image: generate3DIcon('park', 'green', 'Park Trip'),
    desc: 'Go play at the playground, swings, and bike paths with parents!'
  },
  {
    id: 'special_treat',
    title: 'Ice Cream / Smoothie Choice',
    costPoints: 60,
    category: 'Treat',
    image: generate3DIcon('icecream', 'yellow', 'Ice Cream'),
    desc: 'Pick your favorite ice cream scoop or fruit smoothie flavor.'
  },
  {
    id: 'late_bedtime',
    title: '30 Mins Weekend Late Bedtime',
    costPoints: 80,
    category: 'Privilege',
    image: generate3DIcon('hotel', 'orange', 'Late Night'),
    desc: 'Stay up an extra 30 minutes on Friday or Saturday night.'
  }
];

export const DEFAULT_REAL_LIFE_REWARD_IMAGES = new Map(
  DEFAULT_REAL_LIFE_REWARDS.map((item) => [item.id, item.image])
);

// Snapshot bundled defaults at module load time before any runtime custom items
// are unshifted into DIGITAL_REWARDS_CATALOG or mutated on state objects.
const DEFAULT_DIGITAL_GEAR_BY_ID = new Map(
  (DIGITAL_REWARDS_CATALOG || [])
    .filter((item) => item && item.id)
    .map((item) => [item.id, JSON.parse(JSON.stringify(item))])
);

const DEFAULT_PROFILE_THEMES_BY_ID = new Map(
  (PROFILE_THEMES || [])
    .filter((item) => item && item.id)
    .map((item) => [item.id, JSON.parse(JSON.stringify(item))])
);

/**
 * Allocation-free deep equality matching JSON serialization semantics
 * (ignores undefined own properties and is independent of object key order).
 */
function isJsonEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!isJsonEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  let definedA = 0;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    const va = a[k];
    if (va === undefined) continue;
    definedA++;
    if (!isJsonEqual(va, b[k])) return false;
  }
  let definedB = 0;
  for (let i = 0; i < keysB.length; i++) {
    if (b[keysB[i]] !== undefined) definedB++;
  }
  return definedA === definedB;
}

/**
 * Return only parent-modified default gear items and custom Studio items.
 * Unmodified defaults from DIGITAL_REWARDS_CATALOG (~136 KB) are reconciled
 * on every device during loadState() and reconcileCatalogsAndHeroFields().
 */
export function buildSlimDigitalGear(digitalGear) {
  if (!Array.isArray(digitalGear)) return [];
  const slim = [];
  for (let i = 0; i < digitalGear.length; i++) {
    const item = digitalGear[i];
    if (!item || !item.id) continue;
    const defaultItem = DEFAULT_DIGITAL_GEAR_BY_ID.get(item.id);
    if (!defaultItem || !isJsonEqual(item, defaultItem)) {
      slim.push(item);
    }
  }
  return slim;
}

/**
 * Return only parent-modified default themes and custom Studio themes.
 * Unmodified defaults from PROFILE_THEMES (~3.6 KB) are reconciled
 * unconditionally in reconcileCatalogsAndHeroFields().
 */
export function buildSlimProfileThemes(profileThemes) {
  if (!Array.isArray(profileThemes)) return [];
  const slim = [];
  for (let i = 0; i < profileThemes.length; i++) {
    const theme = profileThemes[i];
    if (!theme || !theme.id) continue;
    const defaultTheme = DEFAULT_PROFILE_THEMES_BY_ID.get(theme.id);
    if (!defaultTheme || !isJsonEqual(theme, defaultTheme)) {
      slim.push(theme);
    }
  }
  return slim;
}

/**
 * Strip regenerated inline SVG image data URIs from default real-life rewards
 * while preserving every entry (deletions, ordering, price edits, custom rewards).
 */
export function buildSlimRealLifeRewards(realLifeRewards) {
  if (!Array.isArray(realLifeRewards)) return [];
  const slim = [];
  for (let i = 0; i < realLifeRewards.length; i++) {
    const reward = realLifeRewards[i];
    if (!reward || typeof reward !== 'object') continue;
    const defaultImage = reward.id ? DEFAULT_REAL_LIFE_REWARD_IMAGES.get(reward.id) : undefined;
    if (defaultImage && (!reward.image || reward.image === defaultImage)) {
      const rest = { ...reward };
      delete rest.image;
      slim.push(rest);
    } else {
      slim.push(reward);
    }
  }
  return slim;
}

/**
 * Reattach default inline SVG image data URIs to default real-life rewards
 * whose image property was omitted during slim serialization. Preserves deletions,
 * price edits, custom rewards, and custom images.
 */
export function hydrateRealLifeRewards(realLifeRewards) {
  if (!Array.isArray(realLifeRewards)) return realLifeRewards;
  for (let i = 0; i < realLifeRewards.length; i++) {
    const reward = realLifeRewards[i];
    if (!reward || typeof reward !== 'object' || !reward.id) continue;
    if (!reward.image) {
      const defaultImage = DEFAULT_REAL_LIFE_REWARD_IMAGES.get(reward.id);
      if (defaultImage) {
        reward.image = defaultImage;
      }
    }
  }
  return realLifeRewards;
}

/**
 * Shared persistence slimmer used by localStorage serialization, BroadcastChannel
 * state broadcasts, and Firestore cloud writes.
 * - Omits static `pets` (restored unconditionally from PETS_DATABASE).
 * - Slims `digitalGear` and `profileThemes` to modified defaults + custom items.
 * - Strips default inline SVG image URIs from `realLifeRewards`.
 */
export function slimCatalogsForPersistence(stateObj) {
  if (!stateObj || typeof stateObj !== 'object') return stateObj;
  const slimmed = { ...stateObj };
  delete slimmed.pets;
  if ('digitalGear' in slimmed) {
    slimmed.digitalGear = buildSlimDigitalGear(slimmed.digitalGear);
  }
  if ('profileThemes' in slimmed) {
    slimmed.profileThemes = buildSlimProfileThemes(slimmed.profileThemes);
  }
  if ('realLifeRewards' in slimmed) {
    slimmed.realLifeRewards = buildSlimRealLifeRewards(slimmed.realLifeRewards);
  }
  return slimmed;
}
