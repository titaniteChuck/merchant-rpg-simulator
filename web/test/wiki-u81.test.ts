// U81: the wiki item lists' header filters, the crafter links to them, Randomize's configuration, and the rolled
// item in the Bonus stats and Suffix cards.
import "./helpers/fake-dom.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as api from "../src/sim/api.ts";
import type { Row } from "../src/ui/dom.ts";
import { applyFilters, cleanFilters, columnValues, type FilterColumn, setAll, toggleValue } from "../src/ui/table-filter.ts";
import { crafterListHref } from "../src/ui/save-edits.ts";
import { parseConfig, validPrefixes, validSuffixes } from "../src/ui/wiki-config.ts";
import { makeRolled, randomConfig, rolledBonus, suffixOnItem } from "../src/ui/wiki-inventory.ts";
import { isWorn, startingGear, configOf } from "../src/ui/hero-gear.ts";

api.loadGameData(JSON.parse(readFileSync(new URL("../../inventory/gamedata.json", import.meta.url), "utf8")));
const src = (f: string) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), "utf8");

const HELM = 667; // Nightmare Helm: str, atkPct and accBns bonus stats
const DAGGER = 15;

// ---------------------------------------------------------------- header filters
const rows: Row[] = [
  { name: "a", made: "Blacksmith", region: "Forest" },
  { name: "b", made: "Armorsmith", region: "Forest" },
  { name: "c", made: "Blacksmith", region: "Desert" },
  { name: "d", made: "", region: "Desert" },
];
const cols: FilterColumn[] = [
  { key: "made", label: "Origin", value: (r) => String(r.made) },
  { key: "region", label: "Region", value: (r) => String(r.region) },
];

test("filters: no entry shows everything; each column's shown values, all columns at once", () => {
  assert.equal(applyFilters(rows, cols, {}).length, 4);
  assert.deepEqual(applyFilters(rows, cols, { made: ["Blacksmith"] }).map((r) => r.name), ["a", "c"]);
  assert.deepEqual(applyFilters(rows, cols, { made: ["Blacksmith"], region: ["Desert"] }).map((r) => r.name), ["c"]);
  assert.deepEqual(applyFilters(rows, cols, { made: [] }), []);
  assert.deepEqual(applyFilters(rows, cols, { unknown: ["x"] }).length, 4, "a column the list has no filter for is ignored");
});

test("filters: values with counts, sorted, the empty value last", () => {
  assert.deepEqual(columnValues(rows, cols[0]), [["Armorsmith", 1], ["Blacksmith", 2], ["", 1]]);
});

test("filters: ticking and unticking; every value ticked again is no filter", () => {
  const all = ["Armorsmith", "Blacksmith", ""];
  let f = toggleValue({}, "made", all, "Armorsmith", false);
  assert.deepEqual(f, { made: ["Blacksmith", ""] });
  f = toggleValue(f, "made", all, "", false);
  assert.deepEqual(f, { made: ["Blacksmith"] });
  f = toggleValue(f, "made", all, "Armorsmith", true);
  f = toggleValue(f, "made", all, "", true);
  assert.deepEqual(f, {});
  assert.deepEqual(setAll({ made: ["x"] }, "made", true), {});
  assert.deepEqual(setAll({}, "made", false), { made: [] });
});

test("filters read back from storage keep string arrays only", () => {
  assert.deepEqual(cleanFilters({ made: ["a", 1], region: "x", kind: [] }), { made: ["a"], kind: [] });
  assert.deepEqual(cleanFilters(null), {});
  assert.deepEqual(cleanFilters([1]), {});
});

test("the item lists filter Region, Slot / Type, Kind, Level, Rarity and Origin; ?origin= sets Origin", () => {
  const w = src("wiki.ts");
  assert.match(w, /\{ key: "made", label: "Origin" \}, \/\/ U81/);
  for (const k of ["region", "kind", "sub", "level", "rarity", "made"]) assert.match(w, new RegExp(`\\{ key: "${k}", label: `));
  assert.match(w, /query\.get\("origin"\)/);
  assert.match(w, /case "items": return itemsPage\(b, query\);/);
});

// ---------------------------------------------------------------- the Save viewer's crafter links
test("a crafter links to the list with most of its recipes, filtered on it", () => {
  assert.equal(crafterListHref(1), "wiki.html#/items/equipment?origin=1");
  assert.equal(crafterListHref(5), "wiki.html#/items/consumable?origin=5"); // Alchemist
  assert.equal(crafterListHref(8), "wiki.html#/items/consumable?origin=8"); // Scribe: its maps have no Origin list
  assert.equal(crafterListHref(7), "wiki.html#/items/material?origin=7"); // Enchanter
  assert.equal(crafterListHref(99), null);
});

// ---------------------------------------------------------------- Randomize
test("Randomize draws a grade, a prefix and a suffix the item can carry, the ascension kept", () => {
  const cfg = parseConfig("equipment", DAGGER, "asc=1");
  const seen = { grades: new Set<number>(), prefixes: new Set<number>(), suffixes: new Set<number>() };
  let n = 0;
  const rnd = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 400; i++) {
    const c = randomConfig(DAGGER, cfg, rnd);
    assert.equal(c.asc, 1);
    assert.ok(c.prefix === 0 || validPrefixes("equipment", DAGGER).includes(c.prefix));
    assert.ok(c.suffix === 0 || validSuffixes("equipment", DAGGER, 1).includes(c.suffix));
    seen.grades.add(c.grade!);
    seen.prefixes.add(c.prefix);
    seen.suffixes.add(c.suffix);
  }
  assert.deepEqual([...seen.grades].sort(), [1, 2, 3, 4, 5]);
  assert.ok(seen.prefixes.has(0) && seen.prefixes.size > 5);
  assert.ok(seen.suffixes.has(0) && seen.suffixes.size > 5);
});

test("Randomize on a Worn item: grade D, no prefix or suffix", () => {
  const worn = configOf(startingGear(1)[0]).id;
  assert.ok(isWorn(worn));
  const c = randomConfig(worn, parseConfig("equipment", worn, ""), () => 0.9);
  assert.deepEqual(c, { asc: 0, prefix: 0, suffix: 0, grade: 1 });
});

// ---------------------------------------------------------------- the rolled item in the cards
test("the Bonus stats card: the rolled bonus stats, the prefix's left to its own card", () => {
  const cfg = parseConfig("equipment", HELM, "grade=5&prefix=11"); // Keen: accBns +2
  const lines = rolledBonus(HELM, cfg, 1)!;
  assert.equal(lines.length, 3);
  const made = makeRolled(HELM, { ...cfg, prefix: 0 }, 1);
  assert.ok(lines.includes(`+${made.accBns} Acc`), lines.join(", "));
  assert.ok(!lines.some((l) => /^Def /.test(l)), "base stats are not bonus stats");
  assert.equal(rolledBonus(DAGGER, parseConfig("equipment", DAGGER, ""), 1), null, "no bonus stats");
});

test("the Suffix card: what the suffix does to the item's base stats", () => {
  assert.equal(suffixOnItem(HELM, parseConfig("equipment", HELM, "grade=5"), 1), "");
  const text = suffixOnItem(HELM, parseConfig("equipment", HELM, "grade=5&suffix=8"), 1);
  assert.match(text, /^Def \d+ → \d+, Mdef \d+ → \d+$/);
});

test("Type and Region cards are twice as wide; no Rolled item section", () => {
  assert.match(src("wiki-data.ts"), /\["Type", .*\{ class: "fc-2" \}\]/);
  assert.match(src("wiki-data.ts"), /\["Region", \.\.\.doubled\(regionCard/);
  assert.doesNotMatch(src("wiki.ts"), /"Rolled item"/);
});

test("Add and Remove are hidden until a save is found", () => {
  const w = src("wiki-inventory.ts");
  assert.match(w, /"➕ Add to inventory"/);
  assert.match(w, /if \(!s\) \{\s*add\.hidden = true;\s*remove\.hidden = true;/);
});
