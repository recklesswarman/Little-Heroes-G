import { getCatalog, onCatalogRegistered } from './storeCatalogs.js';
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

// Snapshot bundled defaults the moment digitalRewardsCatalog registers, before
// runtime custom items are unshifted into DIGITAL_REWARDS_CATALOG or mutated.
let DEFAULT_DIGITAL_GEAR_BY_ID = null;

function captureDefaultDigitalGear(catalog) {
  if (DEFAULT_DIGITAL_GEAR_BY_ID || !Array.isArray(catalog)) return;
  DEFAULT_DIGITAL_GEAR_BY_ID = new Map(
    catalog
      .filter((item) => item && item.id)
      .map((item) => [item.id, JSON.parse(JSON.stringify(item))])
  );
}

onCatalogRegistered('digitalRewardsCatalog', (mod) => {
  captureDefaultDigitalGear(mod?.DIGITAL_REWARDS_CATALOG);
});

function getDefaultDigitalGearById() {
  if (!DEFAULT_DIGITAL_GEAR_BY_ID) {
    captureDefaultDigitalGear(getCatalog('digitalRewardsCatalog')?.DIGITAL_REWARDS_CATALOG);
  }
  return DEFAULT_DIGITAL_GEAR_BY_ID;
}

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

const _digitalGearSlimCache = new WeakMap();
const _profileThemesSlimCache = new WeakMap();
const _realLifeRewardsSlimCache = new WeakMap();

function cloneSnapshotValue(val) {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(cloneSnapshotValue);
  const copy = {};
  for (const [k, v] of Object.entries(val)) {
    if (v !== undefined) copy[k] = cloneSnapshotValue(v);
  }
  return copy;
}

function captureItemSnapshot(item) {
  if (!item || typeof item !== 'object') {
    return { ref: item, keys: null, vals: null, nested: null };
  }
  const keys = Object.keys(item);
  const vals = new Array(keys.length);
  let nested = null;
  for (let i = 0; i < keys.length; i++) {
    const v = item[keys[i]];
    if (v !== null && typeof v === 'object') {
      if (!nested) nested = new Array(keys.length).fill(false);
      nested[i] = true;
      vals[i] = cloneSnapshotValue(v);
    } else {
      vals[i] = v;
    }
  }
  return { ref: item, keys, vals, nested };
}

function matchesItemSnapshot(item, snap) {
  if (item !== snap.ref) return false;
  if (!item || typeof item !== 'object') return true;
  const { keys, vals, nested } = snap;
  let ownKeyCount = 0;
  for (const k in item) {
    if (Object.prototype.hasOwnProperty.call(item, k)) ownKeyCount++;
  }
  if (ownKeyCount !== keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!Object.prototype.hasOwnProperty.call(item, k)) return false;
    const cur = item[k];
    const prev = vals[i];
    if (nested && nested[i]) {
      if (!isJsonEqual(cur, prev)) return false;
    } else if (cur !== prev && !(Number.isNaN(cur) && Number.isNaN(prev))) {
      return false;
    }
  }
  return true;
}

function memoizeCatalogSlimmer(cache, list, computeFn) {
  if (!Array.isArray(list)) return [];
  const cached = cache.get(list);
  if (cached && cached.length === list.length) {
    let allMatch = true;
    for (let i = 0; i < list.length; i++) {
      if (!matchesItemSnapshot(list[i], cached.snapshots[i])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return cached.result;
  }
  const result = computeFn(list);
  const snapshots = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    snapshots[i] = captureItemSnapshot(list[i]);
  }
  cache.set(list, { length: list.length, snapshots, result });
  return result;
}

/**
 * Return only parent-modified default gear items and custom Studio items.
 * Unmodified defaults from DIGITAL_REWARDS_CATALOG (~136 KB) are reconciled
 * on every device during loadState() and reconcileCatalogsAndHeroFields().
 */
export function buildSlimDigitalGear(digitalGear) {
  return memoizeCatalogSlimmer(_digitalGearSlimCache, digitalGear, (list) => {
    const defaultsById = getDefaultDigitalGearById();
    const slim = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item || !item.id) continue;
      const defaultItem = defaultsById ? defaultsById.get(item.id) : undefined;
      if (!defaultItem || !isJsonEqual(item, defaultItem)) {
        slim.push(item);
      }
    }
    return slim;
  });
}

/**
 * Return only parent-modified default themes and custom Studio themes.
 * Unmodified defaults from PROFILE_THEMES (~3.6 KB) are reconciled
 * unconditionally in reconcileCatalogsAndHeroFields().
 */
export function buildSlimProfileThemes(profileThemes) {
  return memoizeCatalogSlimmer(_profileThemesSlimCache, profileThemes, (list) => {
    const slim = [];
    for (let i = 0; i < list.length; i++) {
      const theme = list[i];
      if (!theme || !theme.id) continue;
      const defaultTheme = DEFAULT_PROFILE_THEMES_BY_ID.get(theme.id);
      if (!defaultTheme || !isJsonEqual(theme, defaultTheme)) {
        slim.push(theme);
      }
    }
    return slim;
  });
}

/**
 * Strip regenerated inline SVG image data URIs from default real-life rewards
 * while preserving every entry (deletions, ordering, price edits, custom rewards).
 */
export function buildSlimRealLifeRewards(realLifeRewards) {
  return memoizeCatalogSlimmer(_realLifeRewardsSlimCache, realLifeRewards, (list) => {
    const slim = [];
    for (let i = 0; i < list.length; i++) {
      const reward = list[i];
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
  });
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
