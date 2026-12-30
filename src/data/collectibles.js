// Badges, trophies, stickers and loot from the Shop. They do nothing but stand on the shelf in Hero HQ (#1034).
// The Android app does the same (useOf in HouseholdKidShop.kt, collection in HouseholdKidHq.kt).

const KINDS = new Set(['badges', 'badge', 'trophies', 'trophy', 'stickers', 'sticker', 'loot']);

export const isCollectible = (item) =>
  [item?.category, item?.subCategory || item?.subcategory].some((kind) => KINDS.has(String(kind || '').toLowerCase()));

/** What the kid got in the Shop, in the shape of the trophies that were won (getTrophiesForDisplay). */
export function getShopCollection(state, won = []) {
  const hero = state?.selectedHero;
  const mine = new Set(Array.isArray(hero?.inventory) ? hero.inventory : state?.inventory || []);
  const taken = new Set(won.map((t) => t.id));
  return (state?.digitalGear || [])
    .filter((item) => item && isCollectible(item) && !taken.has(item.id) && [item.id, item.title, item.name].some((key) => key && mine.has(key)))
    .map((item) => ({
      id: item.id,
      title: item.title || item.name,
      category: 'From the Shop',
      emoji: item.icon || '🏅',
      iconColor: 'from-slate-700 to-slate-900',
      dateEarned: 'You got it in the Shop',
      lore: item.desc || '',
      rexPraise: item.voiceLine || `Wow, the ${item.title || item.name}! It looks great on your shelf!`,
      item
    }));
}
