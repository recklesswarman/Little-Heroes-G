// The parts of the shop that get a new item every week (#1037), with the prices and bonuses the owner approved for the 120
// new items (src/data/toyItems.js). Neither ever comes from a model. Music is left out: a tune is code.
import { createHash } from "node:crypto";

export const PARTS = [
  "weapon", "hero_gear", "pet_gear", "accessory", "furniture", "pet_toy", "snack", "sticker", "badge", "trophy", "loot"
] as const;
export type Part = typeof PARTS[number];

export const isPart = (value: unknown): value is Part => PARTS.includes(value as Part);

type Four = readonly [number, number, number, number];
export const RARITIES = ["common", "rare", "epic", "legendary"] as const;
/** Coins, cheapest first, one for each rarity. */
export const PRICES: Record<Part, Four> = {
  weapon: [120, 220, 340, 460],
  hero_gear: [120, 200, 300, 400],
  pet_gear: [180, 220, 300, 380],
  accessory: [90, 160, 260, 360],
  furniture: [80, 120, 160, 220],
  pet_toy: [60, 90, 120, 160],
  snack: [25, 30, 40, 50],
  sticker: [35, 45, 55, 70],
  badge: [90, 150, 220, 300],
  trophy: [120, 200, 300, 380],
  loot: [180, 240, 350, 450]
};
/** Percent, seconds of shield for accessories, points for toys and snacks. A part that isn't here has no bonus. */
export const BONUSES: Partial<Record<Part, Four>> = {
  weapon: [10, 15, 20, 25],
  hero_gear: [5, 8, 10, 12],
  pet_gear: [5, 10, 15, 20],
  accessory: [1, 1, 2, 3],
  pet_toy: [20, 20, 25, 30],
  snack: [25, 30, 35, 40]
};

/** What a part's item can be. The week picks one, so the series differs from week to week. */
const FORMS: Partial<Record<Part, readonly { key: string; words: string }[]>> = {
  pet_gear: [
    { key: "head", words: "a hat, crown or helmet for a pet" }, { key: "back", words: "a cape, backpack or pair of wings for a pet" },
    { key: "chest", words: "a scarf, bow tie or vest for a pet" }, { key: "feet", words: "four little boots or shoes for a pet" }
  ],
  furniture: [
    { key: "bed", words: "a child's bed" }, { key: "desk", words: "a child's desk" }, { key: "petLounge", words: "a cozy pet bed" },
    { key: "rug", words: "a round rug" }, { key: "decor", words: "a lamp or decoration that stands in a child's room" }
  ],
  snack: [
    { key: "hunger", words: "a healthy snack" }, { key: "energy", words: "a piece of fruit or another healthy snack" }, { key: "joy", words: "a healthy snack in a funny shape" }
  ]
};
const WORDS: Record<Part, string> = {
  weapon: "a harmless toy tool that sprays, blows or scrubs, for beating silly sugar bugs while brushing teeth",
  hero_gear: "one thing a child hero wears, such as a helmet, cape, vest or boots",
  pet_gear: "",
  accessory: "one small thing a child hero carries, such as a pin, compass, bottle or umbrella",
  furniture: "",
  pet_toy: "a toy for a pet",
  snack: "",
  sticker: "a sticker with one simple picture",
  badge: "a round badge with one simple picture",
  trophy: "a trophy",
  loot: "a small treasure to collect, such as a shell, gem, coin or little chest"
};

export interface Shape {
  /** 0 to 3, common to legendary. */
  step: number;
  /** Where gear or furniture goes, or what a snack gives. */
  form: string | null;
  price: number;
}

/** Always the same number for the same words, so a run that starts again makes the same choices. */
export function pick(seed: string, sides: number): number {
  return createHash("sha256").update(seed).digest().readUInt32BE(0) % sides;
}

/** Rarity, place and price of a part's item in one week. Above the highest price, a cheaper rarity is taken. */
export function shapeOf(part: Part, seed: string, maxPrice: number): Shape {
  const roll = pick(`${seed}/${part}/rarity`, 100);
  let step = roll < 40 ? 0 : roll < 75 ? 1 : roll < 95 ? 2 : 3;
  while (step > 0 && PRICES[part][step] > maxPrice) step -= 1;
  const forms = FORMS[part];
  return {
    step,
    form: forms ? forms[pick(`${seed}/${part}/form`, forms.length)].key : null,
    price: Math.min(PRICES[part][step], maxPrice)
  };
}

/** What the item is, in words for the model that invents it and the one that looks at its picture. */
export const wordsFor = (part: Part, form: string | null): string =>
  FORMS[part]?.find((each) => each.key === form)?.words ?? WORDS[part];

const NEEDS: Record<string, string> = { hunger: "Full Tummy", energy: "Energy", joy: "Joy" };
const SHELF: Partial<Record<Part, [string, string]>> = {
  sticker: ["Stickers", "sticker"], badge: ["Badges", "badge"], trophy: ["Trophies", "trophy"], loot: ["Loot", "loot"]
};
const SOCKET_ICONS: Record<string, string> = { head: "crown", back: "shield", chest: "security", feet: "sprint" };
const FURNITURE_ICONS: Record<string, string> = { bed: "🛏️", desk: "💻", petLounge: "🛋️", rug: "🌈", decor: "🏆" };

/** One line for the parent about what it does. Null when it is only nice to have. */
export function bonusOf(part: Part, { step, form }: Pick<Shape, "step" | "form">, id = ""): { type: string; amount: number; label: string } | null {
  const amount = BONUSES[part]?.[step];
  if (amount === undefined) return null;
  switch (part) {
    case "weapon": return { type: "damage_boost", amount, label: `+${amount}% Sugar Bug Damage` };
    case "hero_gear": return { type: "hero_xp", amount, label: `+${amount}% XP` };
    case "accessory": return { type: "shield_duration", amount, label: `+${amount}s Minty Shield Duration` };
    case "pet_toy": return { type: "joy_boost", amount, label: `+${amount} Joy` };
    case "snack": return { type: `${form}_boost`, amount, label: `+${amount} ${NEEDS[form ?? "joy"]}` };
    default: {
      const isCoins = pick(`${id}/help`, 2) === 0;
      return { type: isCoins ? "coin_boost" : "xp_boost", amount, label: `+${amount}% ${isCoins ? "Habit Coins" : "Quest XP"}` };
    }
  }
}

export interface NewItem extends Shape {
  part: Part;
  name: string;
  desc: string;
}

/** The shop kind the server's catalog has it as. */
export const soldAs = (part: Part): string => part === "furniture" ? "hq_furniture" : "digital_gear";
/** Bites in one pack of a snack, as the shop's other new snacks have. */
export const SNACK_BITES = 3;

/**
 * The item as the family's own document has it: the fields of the shop's 120 new items, and those of a thing a parent
 * published (toSaved in HouseholdStudio.kt). Kept short, because that document has a size limit.
 */
export function savedItem(id: string, item: NewItem, image: string, createdAt: string): Record<string, unknown> {
  const { part, name, desc, form, price } = item;
  const bonus = bonusOf(part, item, id);
  const base = {
    id, name, title: name, desc, costCoins: price, image, rarity: RARITIES[item.step], deliveryMethod: "hero_shop",
    targetChildProfile: "all", isCustomAI: true, createdAt
  };
  const stat = (percent: number) => bonus ? { statBonusType: bonus.type, statBonusPercent: percent, statBonusLabel: bonus.label } : {};
  const amount = bonus?.amount ?? 0;
  const wow = `Wow, the ${name}!`;
  switch (part) {
    case "weapon": return { ...base, category: "Weapons", subCategory: "weapon", equipSlot: "weapon", archetype: "laser_sword", ...stat(amount), voiceLine: `${wow} Now the sugar bugs had better run, hero!`, icon: "swords" };
    case "hero_gear": return { ...base, category: "Avatar Gear", subCategory: "hero", ...stat(amount), voiceLine: `${wow} That looks great on you, hero!`, icon: "shield" };
    case "pet_gear": return {
      ...base, category: "Pet Gear", subCategory: form, socket: form, equipSlot: form, targetPetSocket: form,
      level: [1, 3, 4, 5][item.step], ...stat(amount), voiceLine: `${wow} Your pet looks great, hero!`, icon: SOCKET_ICONS[form ?? "head"]
    };
    case "accessory": return { ...base, category: "Accessories", subCategory: "shield_upgrade", equipSlot: "shield", shieldDurationBonusSec: amount, ...stat(amount * 20), voiceLine: `${wow} Now your Minty Shield lasts longer, hero!` };
    case "pet_toy": return {
      ...base, category: "Pet Toys", subCategory: "toy", toyType: "ball", statRefillType: "joy", statRefillTarget: "joy", statRefillAmount: amount,
      ...stat(amount), voiceLine: `${wow} Your pet wants to play with it right away, hero!`
    };
    case "snack": return { ...base, category: "Snacks", subCategory: "food", usageType: "multi_use", servingsMax: SNACK_BITES, maxServings: SNACK_BITES, ...stat(amount), voiceLine: `Yum, ${name}! Your pet will love it, hero!` };
    case "furniture": return { ...base, slot: form, furnitureType: form, themeId: "custom", icon: FURNITURE_ICONS[form ?? "decor"], isCustom: true };
    default: {
      const [category, subCategory] = SHELF[part]!;
      return { ...base, category, subCategory, voiceLine: `${wow} Put it on your shelf in Hero HQ, hero!`, icon: "trophy" };
    }
  }
}
