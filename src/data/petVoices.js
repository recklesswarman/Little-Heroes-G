// Which voice each pet has. Imports nothing, so the Android build can read it on its own
// (scripts/android/export-contract.mjs).

export const PET_VOICE_PROFILE_DATA = [
  { key: 'rex', id: '1', name: 'Rex the T-Rex', pitch: 1.25, rate: 1.02, preferred: ['daniel', 'google us english', 'oliver', 'guy', 'ryan'], voicePersona: 'upbeat_hero' },
  { key: 'raptor', id: '2', name: 'Raptor the Velociraptor', pitch: 1.35, rate: 1.10, preferred: ['oliver', 'daniel', 'junior', 'liam', 'google uk english male'], voicePersona: 'swift_sprinter' },
  { key: 'stego', id: '3', name: 'Stego the Stegosaurus', pitch: 0.90, rate: 0.88, preferred: ['samantha', 'karen', 'serena', 'aria', 'google uk english female'], voicePersona: 'calm_guardian' },
  { key: 'pterry', id: '4', name: 'Pterry the Pterodactyl', pitch: 1.40, rate: 1.02, preferred: ['karen', 'siri', 'sky', 'ana', 'jenny', 'google us english'], voicePersona: 'soaring_scout' },
  { key: 'chomper', id: '5', name: 'Chomper the Compsognathus', pitch: 1.45, rate: 1.10, preferred: ['junior', 'oliver', 'daniel', 'ana', 'google us english'], voicePersona: 'playful_pip' },
  { key: 'brachio', id: '6', name: 'Brachio the Brachiosaurus', pitch: 0.85, rate: 0.85, preferred: ['arthur', 'christopher', 'ryan', 'google uk english male', 'daniel'], voicePersona: 'gentle_giant' },
  { key: 'dippy', id: '7', name: 'Dippy the Diplodocus', pitch: 1.05, rate: 0.92, preferred: ['daniel', 'guy', 'ryan', 'google uk english male'], voicePersona: 'steady_explorer' },
  { key: 'spino', id: '8', name: 'Spino the Spinosaurus', pitch: 0.95, rate: 0.88, preferred: ['guy', 'arthur', 'christopher', 'google uk english male', 'daniel'], voicePersona: 'deep_titan' },
  { key: 'sparky', id: '9', name: 'Sparky the Dragon', pitch: 1.30, rate: 1.05, preferred: ['liam', 'daniel', 'oliver', 'guy', 'google us english'], voicePersona: 'fiery_adventurer' },
  { key: 'aero', id: '10', name: 'Aero the Griffin', pitch: 1.20, rate: 1.00, preferred: ['serena', 'karen', 'siri', 'sonia', 'google uk english female'], voicePersona: 'noble_skywing' },
  { key: 'blaze', id: '11', name: 'Blaze the Phoenix', pitch: 1.15, rate: 0.98, preferred: ['karen', 'samantha', 'serena', 'aria', 'google us english'], voicePersona: 'radiant_phoenix' },
  { key: 'hydra', id: '12', name: 'Hydra the Sea Serpent', pitch: 0.90, rate: 0.90, preferred: ['eric', 'daniel', 'arthur', 'christopher', 'google uk english male'], voicePersona: 'ocean_sage' },
  { key: 'luna', id: '13', name: 'Luna the Unicorn', pitch: 1.10, rate: 0.90, preferred: ['samantha', 'siri', 'serena', 'jenny', 'aria', 'google us english'], voicePersona: 'starlight_dreamer' },
  { key: 'kira', id: '14', name: 'Kira the Kirin', pitch: 1.25, rate: 1.00, preferred: ['siri', 'samantha', 'karen', 'aria', 'google uk english female'], voicePersona: 'mystic_breeze' },
  { key: 'boulder', id: '15', name: 'Boulder the Crystal Golem', pitch: 0.80, rate: 0.82, preferred: ['arthur', 'guy', 'christopher', 'google uk english male', 'daniel'], voicePersona: 'crystal_sentinel' },
  { key: 'cosmo', id: '16', name: 'Cosmo the Cyber Mech', pitch: 1.20, rate: 1.05, preferred: ['siri', 'daniel', 'oliver', 'ryan', 'google us english'], voicePersona: 'cosmic_navigator' },
  { key: 'leo', id: '17', name: 'Leo the Lion', pitch: 1.00, rate: 0.95, preferred: ['daniel', 'guy', 'arthur', 'christopher', 'google uk english male'], voicePersona: 'brave_heart' },
  { key: 'stripe', id: '18', name: 'Stripe the Tiger', pitch: 1.30, rate: 1.05, preferred: ['samantha', 'oliver', 'karen', 'jenny', 'google us english'], voicePersona: 'agile_pouncer' },
  { key: 'fang', id: '19', name: 'Fang the Wolf', pitch: 0.95, rate: 0.90, preferred: ['arthur', 'guy', 'ryan', 'google uk english male', 'daniel'], voicePersona: 'moonlit_tracker' },
  { key: 'scout', id: '20', name: 'Scout the Eagle', pitch: 1.15, rate: 1.00, preferred: ['karen', 'siri', 'serena', 'sonia', 'google us english'], voicePersona: 'horizon_watcher' },
  { key: 'gnasher', id: '21', name: 'Gnasher the Shark', pitch: 0.90, rate: 0.92, preferred: ['guy', 'arthur', 'daniel', 'christopher', 'google us english'], voicePersona: 'reef_champion' },
  { key: 'shadow-sm', id: '22', name: 'Shadow the Panther', pitch: 1.05, rate: 0.95, preferred: ['oliver', 'daniel', 'guy', 'ryan', 'google uk english male'], voicePersona: 'velvet_prowler' },
  { key: 'barnaby', id: '23', name: 'Barnaby the Bear', pitch: 0.85, rate: 0.90, preferred: ['daniel', 'arthur', 'guy', 'christopher', 'google uk english male'], voicePersona: 'cozy_protector' },
  { key: 'ollie', id: '24', name: 'Ollie the Otter', pitch: 1.30, rate: 1.05, preferred: ['siri', 'oliver', 'samantha', 'ana', 'jenny', 'google us english'], voicePersona: 'river_splasher' },
  { key: 'aqua_drake', name: 'Aqua Drake', pitch: 1.05, rate: 0.92, preferred: ['eric', 'daniel', 'arthur', 'ryan', 'google uk english male'], voicePersona: 'tidal_drake' },
  { key: 'aqua', name: 'Aqua Drake', pitch: 1.05, rate: 0.92, preferred: ['eric', 'daniel', 'arthur', 'ryan', 'google uk english male'], voicePersona: 'tidal_drake' },
  { key: 'bella', name: 'Bella the Bunny', pitch: 1.45, rate: 1.05, preferred: ['samantha', 'bella', 'junior', 'ana', 'jenny', 'google us english'], voicePersona: 'meadow_hopper' },
  { key: 'pip', name: 'Pip the Phoenix', pitch: 1.35, rate: 1.00, preferred: ['liam', 'daniel', 'oliver', 'guy', 'google us english'], voicePersona: 'ember_chirper' },
  { key: 'bedtime_narrator', name: 'Bedtime Narrator', pitch: 0.98, rate: 0.85, preferred: ['samantha', 'siri', 'serena', 'jenny', 'aria', 'sonia', 'google uk english female', 'google us english'], voicePersona: 'soothing_storyteller' }
];

/**
 * Maps canonical companion pet keys (from normalizePetKey) to verified Kokoro v1.0 voice IDs
 * present in standard voices-v1.0.bin.
 */
export const PET_KOKORO_VOICES = Object.freeze({
  rex: 'am_adam',
  raptor: 'am_adam',
  stego: 'bf_emma',
  pterry: 'af_sky',
  chomper: 'af_sky',
  brachio: 'bm_george',
  dippy: 'am_michael',
  spino: 'am_michael',
  sparky: 'am_adam',
  aero: 'bf_emma',
  blaze: 'af_bella',
  hydra: 'bm_george',
  luna: 'af_heart',
  kira: 'bf_emma',
  boulder: 'am_michael',
  cosmo: 'am_adam',
  leo: 'am_michael',
  stripe: 'af_bella',
  fang: 'bm_george',
  scout: 'af_sarah',
  gnasher: 'am_michael',
  'shadow-sm': 'bm_george',
  shadow_sm: 'bm_george',
  barnaby: 'bm_george',
  ollie: 'af_sky',
  aqua_drake: 'bm_george',
  aqua: 'bm_george',
  bella: 'af_bella',
  pip: 'af_sky',
  bedtime_narrator: 'af_heart'
});
