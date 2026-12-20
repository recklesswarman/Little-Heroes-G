/**
 * Bedtime AI Storybook Data & Realm Catalog
 * Little Hero Adventures - Bedtime Storybook Engine
 *
 * Catalog data and procedural story builders live in shared/storyEngine/bedtimeCatalog.js
 * so Express, Cloud Functions, and the frontend share one source of truth.
 */
import { getBedtimeRealm } from '../../shared/storyEngine/bedtimeCatalog.js';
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

export const CONSTELLATION_STICKERS = [
  {
    id: 'starlight_dino',
    name: 'Starlight Dino',
    emoji: '🦖',
    glowColor: '#2ecc71',
    description: 'Awarded for peaceful bedtime bravery across prehistoric lands'
  },
  {
    id: 'cosmic_rocket',
    name: 'Comet Hopper',
    emoji: '🚀',
    glowColor: '#00d2d3',
    description: 'Awarded for zooming peacefully into zero-gravity dreams'
  },
  {
    id: 'pirate_compass',
    name: 'Compass of Dreams',
    emoji: '🧭',
    glowColor: '#ffb961',
    description: 'Awarded for navigating calm midnight waters to Slumber Cove'
  },
  {
    id: 'guardian_dragon',
    name: 'Sleeping Dragon',
    emoji: '🐉',
    glowColor: '#f39c12',
    description: 'Awarded for warming the castle hearth with quiet kindness'
  },
  {
    id: 'moon_feather',
    name: 'Golden Moon Feather',
    emoji: '🪶',
    glowColor: '#ffb961',
    description: 'Awarded for drifting softly into dreamland like a gentle feather'
  },
  {
    id: 'slumber_whale',
    name: 'Singing Slumber Whale',
    emoji: '🐋',
    glowColor: '#00d2d3',
    description: 'Awarded for calm, deep breathing under the starlight ocean'
  },
  {
    id: 'starlight_shield',
    name: 'Pearly Shield of Valor',
    emoji: '🛡️',
    glowColor: '#2ecc71',
    description: 'Awarded for brushing teeth and protecting hero smiles'
  },
  {
    id: 'astro_teddy',
    name: 'Astronaut Teddy',
    emoji: '🧸',
    glowColor: '#ffb961',
    description: 'Awarded for putting on fluffy pajamas and snuggling in tight'
  },
  {
    id: 'glowing_fern',
    name: 'Bioluminescent Fern',
    emoji: '🌿',
    glowColor: '#2ecc71',
    description: 'Awarded for tidying toys and leaving pathways sparkling clean'
  },
  {
    id: 'nebula_lantern',
    name: 'Stardust Lantern',
    emoji: '🏮',
    glowColor: '#00d2d3',
    description: 'Awarded for lighting the dark with calm courage'
  },
  {
    id: 'crystal_comet',
    name: 'Twinkling Ice Comet',
    emoji: '☄️',
    glowColor: '#00d2d3',
    description: 'Awarded for sharing warmth and taking gentle turns'
  },
  {
    id: 'aurora_crown',
    name: 'Northern Aurora Crown',
    emoji: '👑',
    glowColor: '#ffb961',
    description: 'Awarded for being a peaceful bedtime guardian tonight'
  }
];

/**
 * Generate Procedural Animated Fallback SVG Vignettes
 * Guaranteed 100% offline-ready, strictly adhering to zero pink/purple palette.
 * Supports all canonical and extended realms with interactive tap coordinates.
 */
export function generateFallbackSvg(realmId, chapterNumber = 1, customItemText = '') {
  const realm = getBedtimeRealm(realmId);
  const safeText = (customItemText || '').replace(/[<>&"]/g, '').slice(0, 32);
  const ch = Number(chapterNumber) || 1;

  if (realm.id === 'space') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="spaceSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#050f18"/>
            <stop offset="60%" stop-color="#091b29"/>
            <stop offset="100%" stop-color="#0f2b3e"/>
          </linearGradient>
          <radialGradient id="nebulaGlow" cx="60%" cy="30%" r="50%">
            <stop offset="0%" stop-color="#00d2d3" stop-opacity="0.3"/>
            <stop offset="100%" stop-color="#050f18" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill="url(#spaceSky)"/>
        <rect width="800" height="500" fill="url(#nebulaGlow)"/>
        
        <!-- Interactive Twinkling Stars -->
        <g fill="#ffffff" class="interactive-stars">
          <circle cx="80" cy="60" r="3" opacity="0.9" class="cursor-pointer transition-all hover:scale-150" data-chime="523.25"/>
          <circle cx="200" cy="90" r="2" opacity="0.7" class="cursor-pointer transition-all hover:scale-150" data-chime="587.33"/>
          <circle cx="340" cy="40" r="3.5" opacity="0.95" class="cursor-pointer transition-all hover:scale-150" data-chime="659.25"/>
          <circle cx="520" cy="75" r="2.5" opacity="0.8" class="cursor-pointer transition-all hover:scale-150" data-chime="783.99"/>
          <circle cx="680" cy="50" r="3" opacity="0.9" class="cursor-pointer transition-all hover:scale-150" data-chime="880.00"/>
          <circle cx="150" cy="180" r="2" opacity="0.6"/>
          <circle cx="720" cy="190" r="2.5" opacity="0.7"/>
          <circle cx="600" cy="240" r="2" opacity="0.8"/>
        </g>
        
        <!-- Glowing Sleepy Moon -->
        <g class="cursor-pointer" data-chime="1046.50">
          <circle cx="650" cy="130" r="65" fill="#ffb961" opacity="0.15"/>
          <circle cx="650" cy="130" r="45" fill="#ffb961"/>
          <circle cx="665" cy="120" r="42" fill="#091b29"/>
          <path d="M640 125 Q648 135 656 125" stroke="#050f18" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        </g>
        
        <!-- Asteroid Surface -->
        <path d="M-20 420 Q180 370 400 410 T820 400 L820 520 L-20 520 Z" fill="#122736"/>
        <path d="M-20 450 Q220 410 480 440 T820 430 L820 520 L-20 520 Z" fill="#091520"/>
        
        <!-- Retro Rocket Ship -->
        <g transform="translate(180, 240) rotate(-15)">
          <path d="M0 -70 Q35 0 35 60 L-35 60 Q-35 0 0 -70 Z" fill="#e0f2fe"/>
          <path d="M-35 40 L-60 70 L-35 60 Z" fill="#00d2d3"/>
          <path d="M35 40 L60 70 L35 60 Z" fill="#00d2d3"/>
          <circle cx="0" cy="0" r="16" fill="#091b29" stroke="#ffb961" stroke-width="4"/>
          <path d="M-20 60 Q0 110 0 110 Q0 110 20 60 Z" fill="#f39c12" opacity="0.85"/>
          <path d="M-10 60 Q0 90 0 90 Q0 90 10 60 Z" fill="#ffb961"/>
        </g>

        <!-- Companion Avatar with Space Helmet -->
        <g transform="translate(420, 310)" class="cursor-pointer" data-chime="659.25">
          <ellipse cx="40" cy="65" rx="35" ry="40" fill="#2ecc71"/>
          <ellipse cx="45" cy="70" rx="20" ry="25" fill="#86efac"/>
          <path d="M10 80 Q-25 90 -40 70 Q-15 65 10 70 Z" fill="#2ecc71"/>
          <circle cx="65" cy="25" r="30" fill="#2ecc71"/>
          <ellipse cx="78" cy="28" rx="14" ry="10" fill="#2ecc71"/>
          <path d="M68 20 Q75 14 82 20" stroke="#050f18" stroke-width="3" fill="none" stroke-linecap="round"/>
          <circle cx="68" cy="22" r="38" fill="#00d2d3" fill-opacity="0.25" stroke="#00d2d3" stroke-width="3"/>
          <ellipse cx="55" cy="10" rx="10" ry="5" fill="#ffffff" fill-opacity="0.5" transform="rotate(-30 55 10)"/>
          <ellipse cx="25" cy="105" rx="12" ry="7" fill="#27ae60"/>
          <ellipse cx="55" cy="105" rx="12" ry="7" fill="#27ae60"/>
          ${ch >= 3 ? `
            <!-- Zzz Sleeping Bubble -->
            <circle cx="95" cy="5" r="8" fill="#e0f2fe" opacity="0.75"/>
            <text x="92" y="9" font-size="10" fill="#091b29" font-weight="900">z</text>
          ` : ''}
        </g>

        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#050f18" fill-opacity="0.85" stroke="#ffb961" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#ffb961" font-family="sans-serif" font-weight="900" font-size="13">
              HERO GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  if (realm.id === 'dino_jungle' || realm.id === 'dino_slumber_valley') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="dinoSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#040e0b"/>
            <stop offset="50%" stop-color="#081c15"/>
            <stop offset="100%" stop-color="#0d281e"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#dinoSky)"/>
        
        <!-- Glowing Bioluminescent Ferns -->
        <g fill="#2ecc71" opacity="0.6">
          <ellipse cx="60" cy="400" rx="40" ry="80" transform="rotate(-20 60 400)"/>
          <ellipse cx="110" cy="420" rx="35" ry="70" transform="rotate(10 110 420)"/>
          <ellipse cx="700" cy="410" rx="45" ry="90" transform="rotate(25 700 410)"/>
          <ellipse cx="750" cy="430" rx="30" ry="60" transform="rotate(-15 750 430)"/>
        </g>
        
        <!-- Fireflies -->
        <g fill="#ffb961" class="interactive-stars">
          <circle cx="150" cy="220" r="3.5" opacity="0.9" data-chime="523.25"/>
          <circle cx="280" cy="180" r="4.0" opacity="0.85" data-chime="659.25"/>
          <circle cx="620" cy="200" r="3.0" opacity="0.95" data-chime="783.99"/>
          <circle cx="480" cy="140" r="3.5" opacity="0.8" data-chime="880.00"/>
        </g>

        <!-- Cozy Volcanic Mountain in Twilight -->
        <polygon points="400,160 300,360 500,360" fill="#061610"/>
        <polygon points="380,180 400,160 420,180" fill="#f39c12" opacity="0.8"/>

        <!-- Ground Moss -->
        <path d="M-20 380 Q200 340 400 370 T820 360 L820 520 L-20 520 Z" fill="#092017"/>

        <!-- Mama Dino Sleeping in Background -->
        <g transform="translate(180, 290)">
          <ellipse cx="50" cy="60" rx="60" ry="35" fill="#1b4d3e"/>
          <path d="M100 65 Q140 40 160 70 Q145 80 95 75 Z" fill="#1b4d3e"/>
          <circle cx="160" cy="65" r="14" fill="#1b4d3e"/>
          <path d="M155 65 Q160 60 165 65" stroke="#040e0b" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        </g>

        <!-- Explorer Companion with Nightcap -->
        <g transform="translate(480, 310)" class="cursor-pointer" data-chime="587.33">
          <ellipse cx="40" cy="65" rx="35" ry="40" fill="#2ecc71"/>
          <ellipse cx="45" cy="70" rx="20" ry="25" fill="#86efac"/>
          <circle cx="65" cy="25" r="30" fill="#2ecc71"/>
          <polygon points="65,0 95,20 60,25" fill="#f39c12"/>
          <circle cx="95" cy="20" r="7" fill="#ffb961"/>
          <path d="M68 20 Q75 14 82 20" stroke="#040e0b" stroke-width="3" fill="none" stroke-linecap="round"/>
          <ellipse cx="25" cy="105" rx="12" ry="7" fill="#27ae60"/>
          <ellipse cx="55" cy="105" rx="12" ry="7" fill="#27ae60"/>
        </g>

        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#040e0b" fill-opacity="0.85" stroke="#2ecc71" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#2ecc71" font-family="sans-serif" font-weight="900" font-size="13">
              DINO GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  if (realm.id === 'pirate_lagoon' || realm.id === 'starlight_cove') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="pirateSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#030d14"/>
            <stop offset="60%" stop-color="#081824"/>
            <stop offset="100%" stop-color="#0e273a"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#pirateSky)"/>
        
        <!-- Calm Ocean Waves -->
        <path d="M-20 350 Q180 320 400 350 T820 340 L820 520 L-20 520 Z" fill="#00d2d3" opacity="0.3"/>
        <path d="M-20 380 Q220 350 480 380 T820 370 L820 520 L-20 520 Z" fill="#082030"/>

        <!-- Starlight Moon Crescent -->
        <g class="cursor-pointer" data-chime="783.99">
          <circle cx="680" cy="110" r="45" fill="#ffb961" opacity="0.9"/>
          <circle cx="700" cy="100" r="42" fill="#030d14"/>
        </g>

        <!-- Starlight Sloop Resting at Anchor -->
        <g transform="translate(360, 270)">
          <path d="M-50 70 L50 70 L35 100 L-35 100 Z" fill="#ffb961" stroke="#f39c12" stroke-width="3"/>
          <line x1="0" y1="70" x2="0" y2="0" stroke="#050f18" stroke-width="5"/>
          <path d="M0 10 Q35 30 0 65 Z" fill="#e0f2fe"/>
          <circle cx="35" cy="55" r="14" fill="#ffb961" opacity="0.4"/>
          <circle cx="35" cy="55" r="6" fill="#ffb961"/>
          <circle cx="-10" cy="50" r="18" fill="#2ecc71"/>
          <path d="M-15 50 Q-10 45 -5 50" stroke="#050f18" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        </g>

        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#030d14" fill-opacity="0.85" stroke="#00d2d3" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#00d2d3" font-family="sans-serif" font-weight="900" font-size="13">
              COAST GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  if (realm.id === 'whispering_woods') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="woodsSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#040e0b"/>
            <stop offset="60%" stop-color="#081e16"/>
            <stop offset="100%" stop-color="#0c2b20"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#woodsSky)"/>
        <!-- Ancient Trees -->
        <path d="M120 500 L140 220 L160 500 Z" fill="#0a1813"/>
        <path d="M680 500 L660 200 L640 500 Z" fill="#0a1813"/>
        <circle cx="140" cy="200" r="70" fill="#0f2b20" opacity="0.8"/>
        <circle cx="660" cy="180" r="80" fill="#0f2b20" opacity="0.8"/>
        <!-- Glowing Mushrooms -->
        <ellipse cx="260" cy="420" rx="20" ry="12" fill="#2ecc71" opacity="0.85"/>
        <ellipse cx="540" cy="430" rx="18" ry="10" fill="#00d2d3" opacity="0.85"/>
        <!-- Soft Stars -->
        <circle cx="400" cy="80" r="3" fill="#ffb961" opacity="0.9" data-chime="659.25"/>
        <circle cx="300" cy="120" r="2.5" fill="#ffb961" opacity="0.7"/>
        <circle cx="500" cy="100" r="3" fill="#ffffff" opacity="0.8"/>
        <!-- Hollow Tree Bed -->
        <rect x="340" y="320" width="120" height="120" rx="30" fill="#122c22"/>
        <ellipse cx="400" cy="380" rx="40" ry="25" fill="#ffb961" opacity="0.2"/>
        <ellipse cx="400" cy="380" rx="25" ry="15" fill="#2ecc71"/>
        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#040e0b" fill-opacity="0.85" stroke="#2ecc71" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#2ecc71" font-family="sans-serif" font-weight="900" font-size="13">
              WOODS GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  if (realm.id === 'cloud_kingdom') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="cloudSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#08121a"/>
            <stop offset="50%" stop-color="#0e1f2b"/>
            <stop offset="100%" stop-color="#152e3f"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#cloudSky)"/>
        <!-- Floating Clouds -->
        <g fill="#00d2d3" opacity="0.25">
          <circle cx="200" cy="380" r="60"/>
          <circle cx="260" cy="360" r="80"/>
          <circle cx="340" cy="380" r="70"/>
          <circle cx="520" cy="390" r="70"/>
          <circle cx="600" cy="370" r="80"/>
        </g>
        <!-- Golden Crescent Moon -->
        <circle cx="640" cy="120" r="45" fill="#ffb961" opacity="0.9"/>
        <circle cx="660" cy="110" r="42" fill="#08121a"/>
        <!-- Star chimes -->
        <circle cx="160" cy="80" r="3" fill="#ffffff" data-chime="523.25"/>
        <circle cx="400" cy="60" r="3.5" fill="#ffb961" data-chime="659.25"/>
        <!-- Sleeping Cloud Sheep -->
        <g transform="translate(380, 310)">
          <ellipse cx="25" cy="35" rx="35" ry="25" fill="#e0f2fe"/>
          <circle cx="48" cy="24" r="16" fill="#cbd5e1"/>
          <path d="M44 24 Q48 20 52 24" stroke="#08121a" stroke-width="2.5" fill="none"/>
        </g>
        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#08121a" fill-opacity="0.85" stroke="#00d2d3" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#00d2d3" font-family="sans-serif" font-weight="900" font-size="13">
              SKY GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  if (realm.id === 'crystal_caverns' || realm.id === 'coral_sanctuary') {
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
        <defs>
          <linearGradient id="cavernSky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#050c12"/>
            <stop offset="60%" stop-color="#0b1c26"/>
            <stop offset="100%" stop-color="#112a38"/>
          </linearGradient>
        </defs>
        <rect width="800" height="500" fill="url(#cavernSky)"/>
        <!-- Crystal Stalactites -->
        <polygon points="120,0 140,140 160,0" fill="#00d2d3" opacity="0.6"/>
        <polygon points="280,0 300,180 320,0" fill="#ffb961" opacity="0.6"/>
        <polygon points="560,0 580,160 600,0" fill="#00d2d3" opacity="0.6"/>
        <polygon points="680,0 700,120 720,0" fill="#2ecc71" opacity="0.6"/>
        <!-- Reflecting Pool -->
        <ellipse cx="400" cy="420" rx="300" ry="60" fill="#091b29" stroke="#00d2d3" stroke-width="2"/>
        <ellipse cx="400" cy="420" rx="180" ry="30" fill="#00d2d3" opacity="0.25"/>
        <!-- Twinkling Chimes -->
        <circle cx="140" cy="140" r="4" fill="#ffffff" data-chime="783.99"/>
        <circle cx="300" cy="180" r="4" fill="#ffb961" data-chime="880.00"/>
        <circle cx="580" cy="160" r="4" fill="#ffffff" data-chime="1046.50"/>
        ${safeText ? `
          <g transform="translate(400, 465)">
            <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#050c12" fill-opacity="0.85" stroke="#00d2d3" stroke-width="2"/>
            <text x="0" y="2" text-anchor="middle" fill="#00d2d3" font-family="sans-serif" font-weight="900" font-size="13">
              CAVERN GEAR: ${safeText.toUpperCase()}
            </text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  // enchanted_castle
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" class="w-full h-full rounded-3xl overflow-hidden shadow-2xl">
      <defs>
        <linearGradient id="castleSky" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#0a1217"/>
          <stop offset="60%" stop-color="#121e25"/>
          <stop offset="100%" stop-color="#1b2a33"/>
        </linearGradient>
      </defs>
      <rect width="800" height="500" fill="url(#castleSky)"/>
      
      <!-- Stars -->
      <g fill="#ffffff" opacity="0.75" class="interactive-stars">
        <circle cx="90" cy="40" r="2.5" data-chime="523.25"/>
        <circle cx="210" cy="65" r="2.0" data-chime="659.25"/>
        <circle cx="400" cy="35" r="3.0" data-chime="783.99"/>
        <circle cx="650" cy="55" r="2.5" data-chime="880.00"/>
      </g>
      
      <!-- Starlight Golden Moon -->
      <circle cx="160" cy="110" r="45" fill="#ffb961" opacity="0.9"/>
      <circle cx="180" cy="100" r="42" fill="#121e25"/>

      <!-- Stone Castle Turrets & Battlements -->
      <rect x="240" y="220" width="320" height="200" fill="#14222b"/>
      <rect x="210" y="160" width="70" height="260" fill="#182a36"/>
      <polygon points="210,160 245,100 280,160" fill="#ffb961"/>
      <rect x="520" y="160" width="70" height="260" fill="#182a36"/>
      <polygon points="520,160 555,100 590,160" fill="#ffb961"/>
      
      <!-- Glowing Warm Hearth Windows -->
      <rect x="375" y="270" width="50" height="70" rx="25" fill="#f39c12"/>
      <rect x="235" y="200" width="20" height="35" rx="10" fill="#ffb961"/>
      <rect x="545" y="200" width="20" height="35" rx="10" fill="#ffb961"/>

      <polygon points="245,100 245,70 290,85" fill="#2ecc71"/>

      <!-- Ground Hill -->
      <path d="M-20 420 Q400 370 820 420 L820 520 L-20 520 Z" fill="#0d171d"/>

      <!-- Sleeping Friendly Mini Dragon -->
      <g transform="translate(380, 360)" class="cursor-pointer" data-chime="523.25">
        <ellipse cx="25" cy="35" rx="35" ry="25" fill="#2ecc71"/>
        <circle cx="50" cy="20" r="18" fill="#2ecc71"/>
        <path d="M45 18 Q50 12 55 18" stroke="#0a1217" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <circle cx="68" cy="8" r="6" fill="#e0f2fe" opacity="0.6"/>
        <text x="66" y="11" font-size="8" fill="#0a1217" font-weight="900">z</text>
      </g>

      ${safeText ? `
        <g transform="translate(400, 465)">
          <rect x="-180" y="-22" width="360" height="38" rx="19" fill="#0a1217" fill-opacity="0.85" stroke="#ffb961" stroke-width="2"/>
          <text x="0" y="2" text-anchor="middle" fill="#ffb961" font-family="sans-serif" font-weight="900" font-size="13">
            KNIGHT GEAR: ${safeText.toUpperCase()}
          </text>
        </g>
      ` : ''}
    </svg>
  `;
}
