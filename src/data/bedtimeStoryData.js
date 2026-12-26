/**
 * Bedtime AI Storybook Data & Realm Catalog (Compatibility Barrel)
 * Little Hero Adventures - Bedtime Storybook Engine
 *
 * Catalog data and procedural story builders live in shared/storyEngine/bedtimeCatalog.js
 * so Express, Cloud Functions, and the frontend share one source of truth.
 * Browser UI code should import from ./bedtimeUiCatalog.js to keep offline
 * procedural prose banks out of the eager bedtime route chunk.
 */
export {
  BEDTIME_MORALS,
  BEDTIME_REALMS,
  EXTENDED_BEDTIME_REALMS,
  ALL_BEDTIME_REALMS,
  getBedtimeRealm,
  PLOT_ARCHETYPES,
  BANNED_BEDTIME_STOCK_PHRASES,
  BEDTIME_OPENING_BANKS,
  BEDTIME_WHISPER_BANKS,
  generateProceduralBedtimeStory,
  generateFullBedtimeStory
} from '../../shared/storyEngine/bedtimeCatalog.js';

export {
  CONSTELLATION_STICKERS,
  generateFallbackSvg
} from './bedtimeUiCatalog.js';
