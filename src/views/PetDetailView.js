import { store, PET_PRICE_COINS } from '../state/store.js';
import { getPetArchetype, getPetLevelData, calculatePetStatBonus } from '../data/petsData.js';
import { Sound } from '../audio/sfx.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderIcon } from '../utils/icon.js';
import { resolvePet } from '../state/customPets.js';

const SAFE_PET_KEY_RE = /^[a-z0-9_-]+$/i;
function safePetKey(key) {
  const trimmed = typeof key === 'string' ? key.trim() : '';
  return SAFE_PET_KEY_RE.test(trimmed) ? trimmed : 'rex';
}

function clampPetVital(value, fallback) {
  const parsed = value === null || value === undefined || value === '' || typeof value === 'boolean'
    ? NaN
    : Number(value);
  const resolved = Number.isFinite(parsed) ? Math.round(parsed) : fallback;
  return Math.max(0, Math.min(100, resolved));
}

export function renderPetDetailView() {
  const state = store.getState();
  const hero = state.selectedHero || {};
  const petId = state.selectedPetDetailId || '1';
  const pet = resolvePet(typeof store.getAllPets === 'function' ? store.getAllPets() : state.customPets, petId);
  const archetype = getPetArchetype(pet);
  const level = store.getPetLevel(pet.id);
  const levelData = getPetLevelData(level);
  const statBonus = calculatePetStatBonus(pet, level);
  const isOwned = store.isPetUnlocked(pet.id);
  const isEquipped = isOwned && String(hero.activePetId || '1') === String(pet.id);
  const petKey = safePetKey(pet.key);
  const fallbackAvatar = `assets/pets/${petKey}.webp`;
  const currentAvatar = safeImageUrl(pet.avatar, fallbackAvatar);
  const rawStats = store.getPetStats(pet.id, { hunger: 75, hygiene: 85, energy: 90, joy: 80 }) || {};
  const stats = {
    hunger: clampPetVital(rawStats.hunger, 75),
    hygiene: clampPetVital(rawStats.hygiene, 85),
    energy: clampPetVital(rawStats.energy, 90),
    joy: clampPetVital(rawStats.joy, 80)
  };
  const rawPetName = pet.name ?? '';
  const exclusiveGear = Array.isArray(pet.exclusiveGear)
    ? pet.exclusiveGear.filter((gear) => gear && typeof gear === 'object')
    : [
        { name: `${rawPetName}'s Crest`, desc: `Empowers ${rawPetName}'s signature moves`, icon: 'shield' }
      ];

  return `
    <div class="max-w-3xl mx-auto px-4 pt-4 pb-28 flex flex-col gap-5 animate-fade-in select-none">
      
      <!-- Top Navigation -->
      <div class="flex items-center justify-between">
        <button id="pet-detail-back-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-bold px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm min-h-[44px]">
          ${renderIcon('arrow_back', { className: 'text-base' })} Back to Roster
        </button>
        <div class="flex items-center gap-2">
          ${
            isOwned
              ? `
            <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-primary/40">
              ✓ Available
            </span>
          `
              : `
            <span class="bg-amber-950/60 text-amber-300 text-[10px] font-black uppercase px-2.5 py-0.5 rounded-full border border-amber-400/40 inline-flex items-center gap-1">
              ${renderIcon('lock', { className: 'text-xs' })} Locked • ${PET_PRICE_COINS} 🪙
            </span>
          `
          }
          <span class="text-xs font-black uppercase text-secondary tracking-wider">Companion #${escapeHtml(pet.id)}</span>
        </div>
      </div>

      <!-- Introduction Screen Header -->
      <div class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col sm:flex-row items-center justify-between gap-4 text-center sm:text-left">
        <div class="flex flex-col">
          <span class="text-[10px] font-black uppercase tracking-widest text-primary flex items-center justify-center sm:justify-start gap-1">
            ${renderIcon('auto_awesome', { className: 'text-sm' })} ${escapeHtml(archetype.name)} • Level ${escapeHtml(level)} (${escapeHtml(levelData.title)})
          </span>
          <h1 class="font-headline text-2xl sm:text-3xl font-black text-inverse-surface text-shadow">${escapeHtml(pet.name)}</h1>
          <p class="text-sm font-bold text-secondary">${escapeHtml(pet.title)}</p>
        </div>

        <!-- Action Button -->
        <div>
          ${
            isEquipped
              ? `
            <div class="bg-primary/20 text-primary font-headline text-xs font-black px-5 py-3 rounded-2xl border-2 border-primary/40 flex items-center gap-1.5 shadow-xs min-h-[48px]">
              ${renderIcon('check_circle', { className: 'text-lg' })} CURRENT COMPANION
            </div>
          `
              : isOwned
              ? `
            <button id="pet-detail-equip-btn" class="bg-primary text-slate-950 font-headline text-xs font-black px-6 py-3.5 rounded-2xl chunky-btn border-b-2 border-[#1b7a43] shadow-md flex items-center gap-2 hover:brightness-110 active:scale-95 min-h-[48px]">
              ${renderIcon('pets', { className: 'text-lg' })} EQUIP AS COMPANION
            </button>
          `
              : `
            <button id="pet-detail-unlock-btn" data-buy-pet-id="${escapeHtml(pet.id)}" class="bg-amber-500 text-slate-950 font-headline text-xs font-black px-6 py-3.5 rounded-2xl chunky-btn border-b-2 border-amber-700 shadow-md flex items-center gap-2 hover:brightness-110 active:scale-95 min-h-[48px]">
              ${renderIcon('lock_open', { className: 'text-lg' })} UNLOCK: ${PET_PRICE_COINS} 🪙
            </button>
          `
          }
        </div>
      </div>

      <!-- Avatar Stage: Glowing 3D Pedestal with Floating Animation -->
      <div class="relative bg-linear-to-b from-surface-container via-surface-container-low to-[#09141e] rounded-3xl p-6 border-4 border-surface-container-highest min-h-[300px] card-shadow flex flex-col items-center justify-center overflow-hidden">
        
        <!-- Glowing Pedestal Radial Aura -->
        <div class="absolute inset-0 bg-radial ${isOwned ? 'from-primary/20' : 'from-amber-400/15'} via-transparent to-transparent pointer-events-none"></div>

        <!-- 3D Floating Pet Image -->
        <div class="relative z-10 w-52 h-52 flex items-center justify-center animate-float">
          <img 
            id="pet-detail-avatar-img"
            class="w-full h-full object-contain drop-shadow-[0_20px_20px_rgba(0,0,0,0.8)] ${!isOwned ? 'grayscale opacity-60' : ''}" 
            src="${escapeHtml(currentAvatar)}"
            data-fallback-key="${escapeHtml(petKey)}"
            alt="${escapeHtml(pet.name)}"
            loading="lazy"
          />
          ${!isOwned ? renderIcon('lock', { className: 'absolute text-6xl text-amber-300/90 drop-shadow-[0_4px_12px_rgba(0,0,0,0.8)] pointer-events-none' }) : ''}
        </div>

        <!-- 3D Crystal Pedestal Base -->
        <div class="w-48 h-6 bg-linear-to-r from-surface-container-highest via-surface-bright to-surface-container-highest rounded-full border-2 ${isOwned ? 'border-primary/40 shadow-[0_0_25px_rgba(84,233,138,0.3)]' : 'border-amber-400/40 shadow-[0_0_25px_rgba(251,191,36,0.2)]'} mt-2"></div>
      </div>

      <!-- Story Scroll: Dark Inset Text Box with Backstory -->
      <section class="bg-surface-container-lowest rounded-3xl p-5 border-2 border-surface-container-highest shadow-inner flex flex-col gap-2">
        <div class="flex items-center gap-2 text-secondary">
          ${renderIcon('menu_book', { className: 'text-xl' })}
          <h2 class="font-headline text-sm font-black uppercase tracking-wider">Whimsical Backstory</h2>
        </div>
        <p class="font-body text-sm font-medium text-on-surface leading-relaxed italic">
          "${escapeHtml(pet.backstory)}"
        </p>
      </section>

      <!-- Habit Bonus Badge -->
      <div class="bg-linear-to-r from-primary-container/20 to-primary/10 rounded-3xl p-4 border-2 border-primary/40 shadow-xs flex items-center gap-3.5">
        <div class="w-12 h-12 rounded-2xl bg-primary text-slate-950 flex items-center justify-center shrink-0 shadow-md">
          ${renderIcon('military_tech', { className: 'text-2xl' })}
        </div>
        <div class="flex flex-col">
          <span class="text-[10px] font-black uppercase text-primary tracking-wider">Unique Habit Buff • ${escapeHtml(statBonus.label)}</span>
          <span class="font-headline text-sm font-black text-inverse-surface">${escapeHtml(pet.habitBonus || 'Bravery Boost: +10% Quest XP')}</span>
        </div>
      </div>

      <!-- Base Stats Panel (Hunger, Hygiene, Energy, Joy) -->
      <section class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col gap-3.5">
        <h2 class="font-headline text-xs font-black uppercase text-on-surface-variant tracking-wider">Companion Base Vitals</h2>
        
        <div class="grid grid-cols-2 gap-3.5">
          <!-- Hunger -->
          <div class="bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-1">
            <div class="flex justify-between items-center text-xs font-bold">
              <span class="text-error flex items-center gap-1">
                ${renderIcon('restaurant', { className: 'text-sm' })} Hunger
              </span>
              <span class="text-inverse-surface font-black">${stats.hunger}%</span>
            </div>
            <div class="w-full h-3 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest">
              <div class="h-full bg-error rounded-full" style="width: ${stats.hunger}%;"></div>
            </div>
          </div>

          <!-- Hygiene -->
          <div class="bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-1">
            <div class="flex justify-between items-center text-xs font-bold">
              <span class="text-tertiary flex items-center gap-1">
                ${renderIcon('water_drop', { className: 'text-sm' })} Hygiene
              </span>
              <span class="text-inverse-surface font-black">${stats.hygiene}%</span>
            </div>
            <div class="w-full h-3 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest">
              <div class="h-full bg-tertiary rounded-full" style="width: ${stats.hygiene}%;"></div>
            </div>
          </div>

          <!-- Energy -->
          <div class="bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-1">
            <div class="flex justify-between items-center text-xs font-bold">
              <span class="text-secondary flex items-center gap-1">
                ${renderIcon('bolt', { className: 'text-sm' })} Energy
              </span>
              <span class="text-inverse-surface font-black">${stats.energy}%</span>
            </div>
            <div class="w-full h-3 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest">
              <div class="h-full bg-secondary rounded-full" style="width: ${stats.energy}%;"></div>
            </div>
          </div>

          <!-- Joy -->
          <div class="bg-surface-container-high p-3 rounded-2xl border border-surface-container-highest flex flex-col gap-1">
            <div class="flex justify-between items-center text-xs font-bold">
              <span class="text-primary flex items-center gap-1">
                ${renderIcon('mood', { className: 'text-sm' })} Joy
              </span>
              <span class="text-inverse-surface font-black">${stats.joy}%</span>
            </div>
            <div class="w-full h-3 bg-surface-container-lowest rounded-full overflow-hidden p-0.5 border border-surface-container-highest">
              <div class="h-full bg-primary rounded-full" style="width: ${stats.joy}%;"></div>
            </div>
          </div>
        </div>
      </section>

      <!-- Exclusive Gear Showcase -->
      <section class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col gap-3.5">
        <div class="flex justify-between items-center">
          <h2 class="font-headline text-xs font-black uppercase text-on-surface-variant tracking-wider">Exclusive Gear Sets</h2>
          <span class="text-[11px] font-bold text-secondary">Tap any item to inspect</span>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
          ${exclusiveGear
            .map((gear) => {
              const safeGearName = escapeHtml(gear.name);
              const safeGearDesc = escapeHtml(gear.desc);
              return `
              <button data-gear-name="${safeGearName}" data-gear-desc="${safeGearDesc}" class="gear-inspect-btn bg-surface-container-high hover:bg-surface-bright rounded-2xl p-3.5 border-2 border-surface-container-highest flex flex-col items-center justify-center gap-2 chunky-btn-sm text-center active:scale-95 min-h-[80px]">
                <div class="w-12 h-12 rounded-xl bg-surface-container-low flex items-center justify-center text-2xl shadow-inner text-secondary">
                  ${renderIcon(gear.icon || 'shield', { className: 'text-2xl', filled: true })}
                </div>
                <span class="text-xs font-headline font-black text-inverse-surface leading-tight">${safeGearName}</span>
                <span class="text-[10px] text-on-surface-variant line-clamp-1">${safeGearDesc}</span>
              </button>
            `;
            })
            .join('')}
        </div>
      </section>

    </div>
  `;
}

export function attachPetDetailListeners() {
  const avatarImg = document.getElementById('pet-detail-avatar-img');
  if (avatarImg) {
    let fallbackApplied = false;
    avatarImg.addEventListener(
      'error',
      () => {
        if (fallbackApplied) return;
        fallbackApplied = true;
        const fallbackKey = safePetKey(avatarImg.getAttribute('data-fallback-key'));
        avatarImg.src = `assets/pets/${fallbackKey}.png`; // onerror fallback
      },
      { once: true }
    );
  }

  const backBtn = document.getElementById('pet-detail-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => store.navigate('pet_roster'));
  }

  const equipBtn = document.getElementById('pet-detail-equip-btn');
  if (equipBtn) {
    equipBtn.addEventListener('click', () => {
      const state = store.getState();
      store.setActivePet(state.selectedPetDetailId || '1');
      store.notify();
    });
  }

  const unlockBtn = document.getElementById('pet-detail-unlock-btn');
  if (unlockBtn) {
    unlockBtn.addEventListener('click', () => {
      const state = store.getState();
      const petId = unlockBtn.getAttribute('data-buy-pet-id') || state.selectedPetDetailId || '1';
      store.buyPet(petId);
    });
  }

  document.querySelectorAll('.gear-inspect-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.getAttribute('data-gear-name');
      const desc = btn.getAttribute('data-gear-desc');
      Sound.click();
      store.showReward(`Exclusive Gear: ${name}`, desc, 0, 0);
    });
  });
}
