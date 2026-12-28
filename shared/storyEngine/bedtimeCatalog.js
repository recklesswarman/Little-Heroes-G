/**
 * Bedtime AI Storybook Data & Realm Catalog (Compatibility Barrel)
 * Little Hero Adventures - Bedtime Storybook Engine
 *
 * Re-exports both the lean UI/lookup metadata (bedtimeRealms.js) and the
 * offline procedural fallback generator (bedtimeProceduralFallback.js) so
 * server handlers and existing test suites share one entry point.
 */
export {
  BEDTIME_MORALS,
  BEDTIME_REALMS,
  EXTENDED_BEDTIME_REALMS,
  ALL_BEDTIME_REALMS,
  getBedtimeRealm
} from './bedtimeRealms.js';

export {
  PLOT_ARCHETYPES,
  BANNED_BEDTIME_STOCK_PHRASES,
  BEDTIME_OPENING_BANKS,
  BEDTIME_WHISPER_BANKS,
  generateProceduralBedtimeStory,
  generateFullBedtimeStory
} from './bedtimeProceduralFallback.js';
