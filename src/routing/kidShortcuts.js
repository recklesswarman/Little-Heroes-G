import { store } from '../state/store.js';

const NEED_TO_SANCTUARY_DRAWER = Object.freeze({
  hunger: 'feed',
  energy: 'feed',
  hygiene: 'bath',
  joy: 'workout'
});

export function resolveSanctuaryDrawerForNeed(neediestStat) {
  const rawStat = Array.isArray(neediestStat) ? neediestStat[0] : neediestStat;
  if (typeof rawStat !== 'string') return null;
  const normalized = rawStat.trim().toLowerCase();
  return NEED_TO_SANCTUARY_DRAWER[normalized] || null;
}

export function openShopThemes(navStore = store) {
  navStore.navigate('shop', {
    shopMode: 'digital',
    digitalFilter: 'style_trophies'
  });
}

export function openShopBattleGear(navStore = store) {
  navStore.navigate('shop', {
    shopMode: 'digital',
    digitalFilter: 'battle_gear'
  });
}

export function openSanctuaryExpeditions(navStore = store) {
  navStore.navigate('pet_sanctuary', {
    drawer: 'expedition'
  });
}

export function openSanctuaryForNeed(neediestStat, navStore = store) {
  const drawer = resolveSanctuaryDrawerForNeed(neediestStat);
  if (drawer) {
    navStore.navigate('pet_sanctuary', { drawer });
  } else {
    navStore.navigate('pet_sanctuary');
  }
}
