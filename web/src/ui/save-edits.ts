/**
 * U80: the changes the site makes to a save without touching its file, all kept in its overlay (hero-overlay.ts) or
 * next to it in localStorage. Pure functions (node tests import them), storage helpers that degrade to nothing.
 * - Crafter levels (save viewer, Crafters tab): one dropdown per column, Lvl / Asc 1 / Asc 2. A level in Asc 1 or Asc 2
 *   puts the columns before it at 60 (a crafter ascends at level 60: obj.Crafter prestigeUp), "—" takes the
 *   ascension back off.
 * - Inventory (wiki equipment page): items added (compact strings) and save items taken out.
 * - Whether the save's crafter can make an item at an ascension (obj.Crafter startCraft and getMaxAscLevel).
 * - A new, empty save (save viewer, "Create save"), and the name the visitor gives a save (the title above the tabs).
 */
import { G } from "../sim/data.ts";
import { encodeSaveText, parseItem } from "../tools/save.ts";
import type { CrafterLevels, HeroOverlay } from "./hero-overlay.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const local = (): Store | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

// ---------------------------------------------------------------- crafter levels
/** The game's top crafter level (data.CrafterLevelRequirement has 60 levels; the same for each ascension). */
export const MAX_CRAFTER_LEVEL = 60;

/** The levels a crafter shows in the Crafters tab: [Lvl, Asc 1, Asc 2], null for an ascension not reached. */
export function shownLevels(c: Partial<CrafterLevels>): [number, number | null, number | null] {
  const asc = Number(c.ascLevel) || 0, level = Number(c.level) || 1, pl = Number(c.prestigeLevel) || 1;
  return [level, asc === 1 ? pl : asc > 1 ? level : null, asc === 2 ? pl : null];
}

/**
 * A crafter after one column is set (`value` null = "—", the ascension not reached):
 * - Lvl: the level; below 60 on an ascended crafter, the ascensions go (a crafter ascends at 60 only).
 * - Asc 1 at N: ascension 1 at level N, Lvl 60. On a crafter at ascension 2, 60 changes nothing (that is how it
 *   shows) and anything below takes it back to ascension 1. "—": back to ascension 0.
 * - Asc 2 at N: ascension 2 at level N, Lvl 60 (Asc 1 then shows 60). "—": back to ascension 1 at 60.
 */
export function setCrafterLevel(c: Partial<CrafterLevels>, column: 0 | 1 | 2, value: number | null): CrafterLevels {
  const cur: CrafterLevels = { level: Number(c.level) || 1, ascLevel: Number(c.ascLevel) || 0, prestigeLevel: Number(c.prestigeLevel) || 1 };
  const v = value === null ? null : Math.max(1, Math.min(MAX_CRAFTER_LEVEL, Math.trunc(value)));
  const top = MAX_CRAFTER_LEVEL;
  if (column === 0) {
    if (v === null) return cur;
    return v < top && cur.ascLevel > 0 ? { level: v, ascLevel: 0, prestigeLevel: 1 } : { ...cur, level: v };
  }
  if (column === 1) {
    if (v === null) return cur.ascLevel > 0 ? { level: cur.level, ascLevel: 0, prestigeLevel: 1 } : cur;
    if (cur.ascLevel === 2 && v === top) return cur;
    return { level: top, ascLevel: 1, prestigeLevel: v };
  }
  if (v === null) return cur.ascLevel === 2 ? { level: top, ascLevel: 1, prestigeLevel: top } : cur;
  return { level: top, ascLevel: 2, prestigeLevel: v };
}

/** The overlay with a crafter's levels set; none kept once they match the save's crafter (`saved`) again. */
export function withCrafter(o: HeroOverlay, id: number, saved: Partial<CrafterLevels> | undefined, next: CrafterLevels): HeroOverlay {
  const crafters = { ...(o.crafters ?? {}) };
  const same = saved && Number(saved.level) === next.level && (Number(saved.ascLevel) || 0) === next.ascLevel
    && (Number(saved.prestigeLevel) || 1) === next.prestigeLevel;
  if (same) delete crafters[String(id)];
  else crafters[String(id)] = next;
  const out: HeroOverlay = { ...o, crafters };
  if (!Object.keys(crafters).length) delete out.crafters;
  return out;
}

/**
 * U81: the wiki item list of what a crafter makes, its Origin filter on that crafter: the list (equipment, consumables,
 * materials) with the most of its recipes (the Scribe's consumables, the Enchanter's materials); null when it makes none.
 */
export function crafterListHref(id: number): string | null {
  let best: [string, number] = ["", 0];
  for (const type of ["equipment", "consumable", "material"]) {
    const n = Object.values<{ crafterID?: number; materialID?: unknown }>(G.itemData?.[type] ?? {}).filter((it) => it?.crafterID === id && it.materialID).length;
    if (n > best[1]) best = [type, n];
  }
  return best[1] ? `wiki.html#/items/${best[0]}?origin=${id}` : null;
}

// ---------------------------------------------------------------- can the save craft it
export interface CraftCheck {
  ok: boolean;
  /** why not, in a sentence ("" when ok) */
  why: string;
}

/**
 * Whether the save's crafters can make an item at an ascension (obj.Crafter): the item's crafter must be there, at
 * the item level or above (startCraft); an ascended item needs the crafter at that ascension or past it, and at its own
 * ascension the crafter's level for it (prestigeLevel) at the item level or above (getMaxAscLevel); an item with
 * lockPrestige has no ascended craft. Null when nobody crafts the item (a drop, a shop item).
 */
export function craftCheck(crafters: Map<number, Any>, type: string, id: number, asc = 0, names: (id: number) => string = crafterLabel): CraftCheck | null {
  const it = G.itemData?.[type]?.[id];
  const crafterId = Number(it?.crafterID) || 0;
  const hasRecipe = it?.materialID && Object.keys(it.materialID).length > 0;
  if (!crafterId || !hasRecipe) return null;
  const need = Number(it.itemLevel) || 0;
  const who = names(crafterId);
  const c = crafters.get(crafterId);
  if (!c) return { ok: false, why: `This save has no ${who}.` };
  const [level, asc1, asc2] = shownLevels(c);
  if (asc > 0 && it.lockPrestige) return { ok: false, why: "This item has no ascended version." };
  const at = asc === 0 ? level : asc === 1 ? asc1 : asc2;
  if (at === null) return { ok: false, why: `The ${who} hasn't reached ascension ${asc}.` };
  if (at < need) return { ok: false, why: `The ${who} is level ${at}${asc ? ` at ascension ${asc}` : ""}; this item needs level ${need}.` };
  return { ok: true, why: "" };
}

const crafterLabel = (id: number): string => String((G as Any).crafterData?.[id]?.name ?? `crafter #${id}`);

// ---------------------------------------------------------------- inventory
/** What picks an equipment item in the inventory: its id, grade, ascension, prefix and suffix. */
export interface ItemPick { id: number; grade: number; asc: number; prefix: number; suffix: number }

/** Whether a compact string is that equipment item (any rolled stats). */
export function matchesPick(compact: unknown, p: ItemPick): boolean {
  if (typeof compact !== "string") return false;
  const it = parseItem(compact);
  return it.itemType === "equipment" && it.id === p.id && Number(it.grade) === p.grade && (Number(it.prestigeLevel) || 0) === p.asc
    && (Number(it.prefix) || 0) === p.prefix && (Number(it.suffix) || 0) === p.suffix;
}

/** How many of the item a (merged) inventory holds. */
export const countPick = (inventory: unknown, p: ItemPick): number => (Array.isArray(inventory) ? inventory.filter((c) => matchesPick(c, p)).length : 0);

/** The overlay with one item added to the inventory. */
export function addToInventory(o: HeroOverlay, compact: string): HeroOverlay {
  const inv = o.inventory ?? { added: [], removed: [] };
  return { ...o, inventory: { added: [...inv.added, compact], removed: inv.removed } };
}

/**
 * The overlay with one of the item out of the inventory: the last one added here if any (that addition dropped),
 * else one of the save's own (marked removed). `saved`: the save file's inventory (compact strings). Unchanged when
 * there is none.
 */
export function removeFromInventory(o: HeroOverlay, saved: unknown, p: ItemPick): HeroOverlay {
  const inv = o.inventory ?? { added: [], removed: [] };
  for (let i = inv.added.length - 1; i >= 0; i--) {
    if (matchesPick(inv.added[i], p)) return tidy({ ...o, inventory: { added: inv.added.filter((_, k) => k !== i), removed: inv.removed } });
  }
  const left = new Map<string, number>();
  for (const r of inv.removed) left.set(r, (left.get(r) ?? 0) + 1);
  for (const c of Array.isArray(saved) ? saved : []) {
    if (typeof c !== "string") continue;
    const gone = left.get(c) ?? 0;
    if (gone > 0) {
      left.set(c, gone - 1);
      continue;
    }
    if (matchesPick(c, p)) return { ...o, inventory: { added: inv.added, removed: [...inv.removed, c] } };
  }
  return o;
}

const tidy = (o: HeroOverlay): HeroOverlay => {
  if (o.inventory && !o.inventory.added.length && !o.inventory.removed.length) {
    const out = { ...o };
    delete out.inventory;
    return out;
  }
  return o;
};

// ---------------------------------------------------------------- a new save
/** The name a created save is kept under (its file name; the visitor can give it a title). */
export const NEW_SAVE_NAME = "New save";

/**
 * A new, empty save in the game's format: no heroes, an empty inventory, every crafter at level 1 (the Jeweler,
 * Enchanter and Scribe included, so their items can be tried), 0 gold, Standard mode.
 */
export function newSaveRaw(now = Date.now()): Any {
  const ids = Object.keys((G as Any).crafterData ?? {}).map(Number).filter((n) => n > 0).sort((a, b) => a - b);
  return {
    version: 1, gameMode: "Standard", migrationVersion: 3, gold: 0, totalGoldEarned: 0, totalCrafted: 0, totalSales: 0,
    totalWeaponCrafted: 0, totalArmorCrafted: 0, totalPotionCrafted: 0, saveTime: Math.floor(now / 1000),
    hero: [], inventory: [], mapInventory: [], sales: [], currentQuest: [], sellSlotsUnlocked: 1, mapSlotsUnlocked: 1,
    crafter: (ids.length ? ids : [1, 2, 3, 4, 5, 6, 7, 8]).map((id) => ({ id, level: 1, exp: 0, craftStatus: 0, ascLevel: 0, prestigeLevel: 1, prestigeXP: 0 })),
  };
}

/** The new save as the game writes it (PlayerData.txt's encoding). */
export const newSaveText = (now = Date.now()): string => encodeSaveText(newSaveRaw(now));

// ---------------------------------------------------------------- the save's title
export const TITLE_PREFIX = "merchant:save-title:";

/** The name the visitor gave a save (kept per save file name), or the file name. */
export function saveTitle(name: string, storage: Store | undefined = local()): string {
  try {
    return storage?.getItem(TITLE_PREFIX + name) || name;
  } catch {
    return name;
  }
}

/** Keep a save's title; empty or the file name itself removes it. False when storage refused it. */
export function writeSaveTitle(name: string, title: string, storage: Store | undefined = local()): boolean {
  const t = title.trim();
  try {
    if (!storage) return false;
    if (!t || t === name) storage.removeItem(TITLE_PREFIX + name);
    else storage.setItem(TITLE_PREFIX + name, t);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- "Don't show again"
export const SKIP_CRAFT_WARNING = "merchant:skip-craft-warning";
export function skipCraftWarning(storage: Store | undefined = local()): boolean {
  try {
    return storage?.getItem(SKIP_CRAFT_WARNING) === "1";
  } catch {
    return false;
  }
}
export function setSkipCraftWarning(on: boolean, storage: Store | undefined = local()): void {
  try {
    if (on) storage?.setItem(SKIP_CRAFT_WARNING, "1");
    else storage?.removeItem(SKIP_CRAFT_WARNING);
  } catch { /* asked again next time */ }
}
