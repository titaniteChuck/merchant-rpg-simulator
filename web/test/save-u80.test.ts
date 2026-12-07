// U80: the wiki equipment page's grade, prefix "+N" and inventory buttons; the save viewer's Create save, save title
// and crafter level dropdowns. The pure parts: configuration, crafter rules, inventory overlay, new save, title store.
import "./helpers/fake-dom.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../src/sim/api.ts";
import { decodeSaveText, parseItem, parseSave } from "../src/tools/save.ts";
import { applyOverlay, emptyOverlay, mergeInventory, readOverlay, resetHero, writeOverlay } from "../src/ui/hero-overlay.ts";
import {
  addToInventory, countPick, craftCheck, matchesPick, NEW_SAVE_NAME, newSaveRaw, newSaveText, removeFromInventory, saveTitle, setCrafterLevel,
  setSkipCraftWarning, shownLevels, skipCraftWarning, withCrafter, writeSaveTitle,
} from "../src/ui/save-edits.ts";
import { configQuery, configRoute, DEFAULT_GRADE, equipmentAt, normaliseConfig, parseConfig, PREFIX_CORE } from "../src/ui/wiki-config.ts";
import { compactOf } from "../src/ui/hero-gear.ts";
import { makeRolled, pickOf, rolledLines } from "../src/ui/wiki-inventory.ts";

api.loadGameData(JSON.parse(readFileSync(new URL("../../inventory/gamedata.json", import.meta.url), "utf8")));
const example = () => decodeSaveText(readFileSync(new URL("../../site/data/example-save.txt", import.meta.url), "utf8"));

const DAGGER = 15; // Mithril Dagger: weapon, level 11, Blacksmith (1)
const HELM = 667; // Nightmare Helm: head, level 52, Armorsmith (2); the example save holds one at S, suffix 8
const BURNING = 1; // prefix atkBns +2
const TITAN = 20; // prefix hpBns +30: no item stat of its own

function memStorage() {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

// ---------------------------------------------------------------- configuration: the grade
test("an equipment page takes a grade (D..S), B when the URL has none; other types none", () => {
  assert.equal(parseConfig("equipment", DAGGER, "").grade, DEFAULT_GRADE);
  assert.equal(parseConfig("equipment", DAGGER, "grade=5").grade, 5);
  assert.equal(parseConfig("equipment", DAGGER, "grade=9").grade, DEFAULT_GRADE);
  assert.equal(parseConfig("equipment", DAGGER, "grade=x").grade, DEFAULT_GRADE);
  assert.equal(normaliseConfig("consumable", 1, { asc: 1, prefix: 0, suffix: 0, grade: 5 }).grade, undefined);
  assert.equal(parseConfig("map", 22, "grade=5").grade, undefined);
});

test("the grade is in the URL only when not the default", () => {
  assert.equal(configQuery({ asc: 0, prefix: 0, suffix: 0, grade: DEFAULT_GRADE }), "");
  assert.equal(configQuery({ asc: 1, prefix: 0, suffix: 0, grade: 5 }), "?asc=1&grade=5");
  assert.equal(configRoute("equipment", DAGGER, { asc: 0, prefix: BURNING, suffix: 0, grade: 1 }), "#/item/equipment/15?prefix=1&grade=1");
  const cfg = parseConfig("equipment", DAGGER, "prefix=1&grade=4");
  assert.deepEqual(parseConfig("equipment", DAGGER, configRoute("equipment", DAGGER, cfg).split("?")[1]), cfg);
});

test("a flat prefix stat that raises an item stat is the item stat's (atkBns on a weapon's atk), others are not", () => {
  assert.equal(PREFIX_CORE.atkBns, "atk");
  assert.equal(PREFIX_CORE.hpBns, undefined);
  assert.equal(PREFIX_CORE.atkPct, undefined);
  // the engine adds Burning to the weapon's atkBns, its atk unchanged: the table shows "atk +2"
  const plain = equipmentAt(DAGGER, 3, { asc: 0, prefix: 0, suffix: 0 });
  const burning = equipmentAt(DAGGER, 3, { asc: 0, prefix: BURNING, suffix: 0 });
  assert.equal(burning.atk, plain.atk);
  assert.equal((burning.atkBns ?? 0) - (plain.atkBns ?? 0), 2);
});

// ---------------------------------------------------------------- the rolled item
test("the rolled item: seed 1 is stable, another seed rolls the bonus stats again, the grade is the page's", () => {
  const cfg = parseConfig("equipment", HELM, "grade=5");
  const a = makeRolled(HELM, cfg, 1), b = makeRolled(HELM, cfg, 1);
  assert.equal(compactOf(a), compactOf(b));
  assert.equal(a.grade, 5);
  const rolls = new Set(Array.from({ length: 12 }, (_, i) => compactOf(makeRolled(HELM, cfg, 100 + i))));
  assert.ok(rolls.size > 1, "different seeds give different rolls");
  const lines = rolledLines(a);
  assert.ok(lines.some((l) => l.startsWith("Def ")));
  assert.ok(lines.some((l) => /% Atk$/.test(l)), lines.join(", "));
  assert.deepEqual(pickOf(HELM, cfg), { id: HELM, grade: 5, asc: 0, prefix: 0, suffix: 0 });
});

// ---------------------------------------------------------------- crafter levels
test("crafter levels: shown as Lvl / Asc 1 / Asc 2", () => {
  assert.deepEqual(shownLevels({ level: 40, ascLevel: 0, prestigeLevel: 1 }), [40, null, null]);
  assert.deepEqual(shownLevels({ level: 60, ascLevel: 1, prestigeLevel: 44 }), [60, 44, null]);
  assert.deepEqual(shownLevels({ level: 60, ascLevel: 2, prestigeLevel: 7 }), [60, 60, 7]);
});

test("crafter levels: a level in Asc 1 or Asc 2 puts the columns before it at 60; '—' takes the ascension off", () => {
  const fresh = { level: 12, ascLevel: 0, prestigeLevel: 1 };
  assert.deepEqual(setCrafterLevel(fresh, 0, 30), { level: 30, ascLevel: 0, prestigeLevel: 1 });
  assert.deepEqual(setCrafterLevel(fresh, 1, 5), { level: 60, ascLevel: 1, prestigeLevel: 5 });
  assert.deepEqual(setCrafterLevel(fresh, 2, 9), { level: 60, ascLevel: 2, prestigeLevel: 9 });
  assert.deepEqual(shownLevels(setCrafterLevel(fresh, 2, 9)), [60, 60, 9]);
  const asc1 = { level: 60, ascLevel: 1, prestigeLevel: 20 };
  assert.deepEqual(setCrafterLevel(asc1, 1, null), { level: 60, ascLevel: 0, prestigeLevel: 1 });
  assert.deepEqual(setCrafterLevel(asc1, 0, 50), { level: 50, ascLevel: 0, prestigeLevel: 1 }, "below 60 the ascension goes");
  assert.deepEqual(setCrafterLevel(asc1, 0, 60), asc1);
  const asc2 = { level: 60, ascLevel: 2, prestigeLevel: 3 };
  assert.deepEqual(setCrafterLevel(asc2, 2, null), { level: 60, ascLevel: 1, prestigeLevel: 60 });
  assert.deepEqual(setCrafterLevel(asc2, 1, 60), asc2, "Asc 1 shows 60 at ascension 2");
  assert.deepEqual(setCrafterLevel(asc2, 1, 30), { level: 60, ascLevel: 1, prestigeLevel: 30 });
  assert.deepEqual(setCrafterLevel(fresh, 1, 99), { level: 60, ascLevel: 1, prestigeLevel: 60 }, "clamped to 60");
});

test("crafter levels go to the overlay and into the merged save; back to the save's levels, no entry", () => {
  const raw = example();
  const saved = raw.crafter.find((c: { id: number }) => c.id === 7);
  let o = withCrafter(emptyOverlay(), 7, saved, setCrafterLevel(saved, 2, 4));
  assert.deepEqual(o.crafters, { 7: { level: 60, ascLevel: 2, prestigeLevel: 4 } });
  const sv = parseSave(applyOverlay(raw, o));
  assert.deepEqual(shownLevels(sv.crafters.get(7)), [60, 60, 4]);
  assert.equal(sv.crafters.get(7).prestigeXP, saved.prestigeXP, "other fields kept");
  o = withCrafter(o, 7, saved, { level: saved.level, ascLevel: saved.ascLevel, prestigeLevel: saved.prestigeLevel });
  assert.equal(o.crafters, undefined);
  // the hero actions keep the other parts of the overlay
  const withInv = addToInventory(withCrafter(emptyOverlay(), 7, saved, { level: 1, ascLevel: 0, prestigeLevel: 1 }), "x");
  assert.ok(resetHero(withInv, 1).crafters && resetHero(withInv, 1).inventory);
});

// ---------------------------------------------------------------- can the save craft it
test("craftCheck: crafter, item level and ascension (obj.Crafter startCraft / getMaxAscLevel)", () => {
  const crafters = (c: object) => new Map([[2, { id: 2, ...c }]]);
  assert.deepEqual(craftCheck(crafters({ level: 52, ascLevel: 0 }), "equipment", HELM, 0), { ok: true, why: "" });
  const low = craftCheck(crafters({ level: 51, ascLevel: 0 }), "equipment", HELM, 0, () => "Armorsmith");
  assert.equal(low?.ok, false);
  assert.match(low!.why, /Armorsmith is level 51; this item needs level 52/);
  assert.match(craftCheck(crafters({ level: 60, ascLevel: 0 }), "equipment", HELM, 1)!.why, /hasn't reached ascension 1/);
  assert.equal(craftCheck(crafters({ level: 60, ascLevel: 1, prestigeLevel: 52 }), "equipment", HELM, 1)?.ok, true);
  assert.equal(craftCheck(crafters({ level: 60, ascLevel: 1, prestigeLevel: 51 }), "equipment", HELM, 1)?.ok, false);
  assert.equal(craftCheck(crafters({ level: 60, ascLevel: 2, prestigeLevel: 1 }), "equipment", HELM, 1)?.ok, true, "a passed ascension at the crafter's level");
  assert.match(craftCheck(new Map(), "equipment", HELM, 0, () => "Armorsmith")!.why, /no Armorsmith/);
  assert.equal(craftCheck(new Map(), "equipment", 300, 0), null, "Skeletor's Ring: nobody crafts it");
});

// ---------------------------------------------------------------- inventory
test("add and remove: the overlay's inventory, merged into the save", () => {
  const raw = example();
  const cfg = parseConfig("equipment", DAGGER, "grade=4&prefix=1");
  const pick = pickOf(DAGGER, cfg);
  const compact = compactOf(makeRolled(DAGGER, cfg, 7));
  assert.ok(matchesPick(compact, pick));
  assert.equal(parseItem(compact).prefix, BURNING);
  assert.equal(countPick(raw.inventory, pick), 0);
  let o = addToInventory(emptyOverlay(), compact);
  o = addToInventory(o, compact);
  const merged = applyOverlay(raw, o);
  assert.equal(merged.inventory.length, raw.inventory.length + 2);
  assert.equal(countPick(merged.inventory, pick), 2);
  o = removeFromInventory(o, raw.inventory, pick);
  assert.deepEqual(o.inventory, { added: [compact], removed: [] }, "an added one goes first");
  o = removeFromInventory(o, raw.inventory, pick);
  assert.equal(o.inventory, undefined);
  assert.equal(removeFromInventory(o, raw.inventory, pick), o, "none left: unchanged");
});

test("removing an item the save file holds marks it removed; the merge takes one occurrence out", () => {
  const raw = example();
  const helm = { id: HELM, grade: 5, asc: 0, prefix: 0, suffix: 8 };
  const before = countPick(raw.inventory, helm);
  assert.ok(before >= 1);
  const o = removeFromInventory(emptyOverlay(), raw.inventory, helm);
  assert.equal(o.inventory?.removed.length, 1);
  assert.equal(countPick(applyOverlay(raw, o).inventory, helm), before - 1);
  assert.deepEqual(mergeInventory(["a", "b", "a"], { added: ["c"], removed: ["a"] }), ["b", "a", "c"]);
});

test("the overlay's inventory and crafters survive storage, damaged entries are dropped", () => {
  const s = memStorage();
  const o = { ...addToInventory(emptyOverlay(), "3|F|5|1|0|0|A1B1C1D1|0|A0B0C0|0"), crafters: { 2: { level: 60, ascLevel: 1, prestigeLevel: 3 } } };
  assert.ok(writeOverlay("x", o, s));
  assert.deepEqual(readOverlay("x", s), o);
  s.setItem("merchant:hero-overlay:y", JSON.stringify({ inventory: { added: [1, "ok"], removed: "no" }, crafters: { 1: { level: "a" } } }));
  assert.deepEqual(readOverlay("y", s), { edits: {}, created: [], inventory: { added: ["ok"], removed: [] } });
});

// ---------------------------------------------------------------- a new save, its title, the opt-out
test("a new save: the game's encoding, no heroes, empty inventory, every crafter at level 1", () => {
  const raw = decodeSaveText(newSaveText(0));
  assert.deepEqual(raw, newSaveRaw(0));
  const sv = parseSave(raw);
  assert.equal(sv.heroes.length, 0);
  assert.equal(sv.inventory.length, 0);
  assert.deepEqual([...sv.crafters.keys()], [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok([...sv.crafters.values()].every((c) => shownLevels(c).join() === "1,,"));
  assert.equal(NEW_SAVE_NAME, "New save");
});

test("the save's title: kept per file name, empty or the file name removes it", () => {
  const s = memStorage();
  assert.equal(saveTitle("PlayerData.txt", s), "PlayerData.txt");
  assert.ok(writeSaveTitle("PlayerData.txt", "  Main game ", s));
  assert.equal(saveTitle("PlayerData.txt", s), "Main game");
  writeSaveTitle("PlayerData.txt", "", s);
  assert.equal(s.m.size, 0);
  writeSaveTitle("PlayerData.txt", "PlayerData.txt", s);
  assert.equal(s.m.size, 0);
  assert.equal(writeSaveTitle("a", "b", undefined), false);
});

test("Don't show again is remembered", () => {
  const s = memStorage();
  assert.equal(skipCraftWarning(s), false);
  setSkipCraftWarning(true, s);
  assert.equal(skipCraftWarning(s), true);
  setSkipCraftWarning(false, s);
  assert.equal(skipCraftWarning(s), false);
});
