/**
 * U80 (U81): an equipment page's item and the save's inventory. The page's configuration (grade, ascension, prefix, suffix)
 * makes one item, its bonus stats rolled with a seed (1 until Randomize); "Add to inventory" puts that item in the
 * inventory of the save kept in this browser, "Remove from inventory" takes one of it out (same id, grade, ascension,
 * prefix and suffix: any rolled stats). Both go to the save's overlay (hero-overlay.ts, save-edits.ts), never to the
 * file, so the save viewer and the tools see them and Reset… stays possible.
 *
 * Before adding, the save's crafters are checked (save-edits craftCheck: the item's crafter at the item level, and at
 * the ascension); when they can't make it the visitor confirms ("Don't show again" remembers the answer).
 *
 * U81: Randomize also draws the grade, prefix and suffix (randomConfig); the roll shows in the page's Bonus stats card
 * (rolledBonus) and Suffix card (suffixOnItem), not in a section of its own; Add and Remove are hidden without a save.
 */
import { decodeSaveText, EQUIP_BONUS, parseSave, type Save } from "../tools/save.ts";
import { el, fmt, toast } from "./dom.ts";
import { compactOf, gradeOptions } from "./hero-gear.ts";
import { applyOverlay, type HeroOverlay, readOverlay, writeOverlay } from "./hero-overlay.ts";
import { addToInventory, craftCheck, countPick, type ItemPick, removeFromInventory, saveTitle, setSkipCraftWarning, skipCraftWarning } from "./save-edits.ts";
import { getSave } from "./save-store.ts";
import { DEFAULT_GRADE, equipmentAt, type ItemConfig, validPrefixes, validSuffixes } from "./wiki-config.ts";
import { bonusLabel } from "./wiki-items.ts";
import { crafterName } from "./names.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

/** A new roll's seed (Randomize). */
export const newSeed = (): number => 2 + Math.floor(Math.random() * 2_000_000_000);

const CORE: [string, string][] = [["atk", "Atk"], ["matk", "Matk"], ["acc", "Acc"], ["crit", "Crit"], ["def", "Def"], ["mdef", "Mdef"]];

/** The rolled item's stats as text ("Atk 120", "+12 Str", "+5% Atk"), the item's own first. */
export function rolledLines(made: Any): string[] {
  if (!made) return [];
  const own = CORE.filter(([k]) => typeof made[k] === "number" && made[k]).map(([k, label]) => `${label} ${fmt.format(made[k])}`);
  const bonus = EQUIP_BONUS.filter((k) => k !== "UNUSED" && typeof made[k] === "number" && made[k]).map((k) => {
    const v: number = made[k];
    const pct = v > -1 && v < 1;
    const n = pct ? `${Math.round(Math.abs(v) * 1000) / 10}%` : fmt.format(Math.abs(v));
    return `${v < 0 ? "−" : "+"}${n} ${bonusLabel(k)}`;
  });
  return [...own, ...bonus];
}

/** The page's item made at its configuration and seed (null when the engine can't make it). */
export const makeRolled = (id: number, cfg: ItemConfig, seed: number): Any | null => equipmentAt(id, cfg.grade ?? DEFAULT_GRADE, cfg, seed);

/**
 * U81: the rolled item's bonus stats for the page's Bonus stats card ("+9 Str, +7% Atk"): the item's own roll, without
 * the prefix (the Prefix card says what it adds); null when the item has none or can't be made.
 */
export function rolledBonus(id: number, cfg: ItemConfig, seed: number): string[] | null {
  const made = makeRolled(id, { ...cfg, prefix: 0 }, seed);
  if (!made) return null;
  const own = new Set(CORE.map(([k]) => k));
  const lines = rolledLines(Object.fromEntries(Object.entries(made).filter(([k]) => !own.has(k))));
  return lines.length ? lines : null;
}

/** U81: what the suffix does to the item's base stats at the page's grade ("Def 98 → 103, Mdef 49 → 52"); "" without one. */
export function suffixOnItem(id: number, cfg: ItemConfig, seed: number): string {
  if (!cfg.suffix) return "";
  const before = makeRolled(id, { ...cfg, prefix: 0, suffix: 0 }, seed), after = makeRolled(id, { ...cfg, prefix: 0 }, seed);
  if (!before || !after) return "";
  return CORE.filter(([k]) => typeof before[k] === "number" && typeof after[k] === "number" && before[k] !== after[k])
    .map(([k, label]) => `${label} ${fmt.format(before[k])} → ${fmt.format(after[k])}`).join(", ");
}

/**
 * U81: Randomize's configuration: a grade drawn among the item's (D … S; Worn items D only), and a prefix and a suffix
 * each left off half the time, else drawn among those the item can carry (the suffixes at its ascension). The
 * ascension stays. `rnd`: a [0, 1) source (Math.random; tests pass their own).
 */
export function randomConfig(id: number, cfg: ItemConfig, rnd: () => number = Math.random): ItemConfig {
  const pickOne = <T>(a: T[]): T => a[Math.min(a.length - 1, Math.floor(rnd() * a.length))];
  const grades = gradeOptions(id);
  const prefixes = validPrefixes("equipment", id), suffixes = validSuffixes("equipment", id, cfg.asc);
  const grade = pickOne(grades);
  const prefix = prefixes.length && rnd() >= 0.5 ? pickOne(prefixes) : 0;
  const suffix = suffixes.length && rnd() >= 0.5 ? pickOne(suffixes) : 0;
  return { asc: cfg.asc, prefix, suffix, grade };
}

/** What the page's inventory buttons pick: the item of the configuration. */
export const pickOf = (id: number, cfg: ItemConfig): ItemPick =>
  ({ id, grade: cfg.grade ?? DEFAULT_GRADE, asc: cfg.asc, prefix: cfg.prefix, suffix: cfg.suffix });

// ---------------------------------------------------------------- the save kept in this browser
interface Stored { name: string; raw: Any; overlay: HeroOverlay; sv: Save }

/** The kept save with its overlay merged, or null (none kept, or not readable). */
async function storedSave(): Promise<Stored | null> {
  const s = await getSave();
  if (!s) return null;
  try {
    const raw = decodeSaveText(s.text);
    const overlay = readOverlay(s.name);
    return { name: s.name, raw, overlay, sv: parseSave(applyOverlay(raw, overlay)) };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- confirm with "Don't show again"
/**
 * A modal question with an opt-out checkbox: resolves { ok, optOut }. Without <dialog> support, the browser's confirm
 * (no checkbox).
 */
export function confirmDialog(question: string, detail: string, optOutLabel: string, okLabel = "Add anyway"): Promise<{ ok: boolean; optOut: boolean }> {
  const dialog = el("dialog", { class: "confirm-dialog", "aria-label": question }) as HTMLDialogElement;
  if (typeof dialog.showModal !== "function") {
    const ok = typeof confirm !== "function" || confirm(detail ? `${question}\n\n${detail}` : question);
    return Promise.resolve({ ok, optOut: false });
  }
  const box = el("input", { type: "checkbox" }) as HTMLInputElement;
  const cancel = el("button", { type: "button", class: "secondary" }, "Cancel");
  const ok = el("button", { type: "button", class: "primary" }, okLabel);
  dialog.append(el("p", { class: "confirm-q" }, question), ...(detail ? [el("p", { class: "muted small" }, detail)] : []),
    el("label", { class: "confirm-opt" }, box, " ", optOutLabel), el("div", { class: "confirm-btns" }, cancel, ok));
  document.body.append(dialog);
  return new Promise((resolve) => {
    let answer = false;
    cancel.addEventListener("click", () => dialog.close());
    ok.addEventListener("click", () => {
      answer = true;
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve({ ok: answer, optOut: answer && box.checked });
    });
    dialog.showModal();
    ok.focus();
  });
}

// ---------------------------------------------------------------- the buttons
/**
 * Randomize, Add to inventory and Remove from inventory (only when the inventory holds the item), for the title's
 * line. The save is read when drawn: until then, and without a save, Add is disabled and says why.
 */
export function inventoryActions(id: number, cfg: ItemConfig, seed: number, onRandomize: () => void): HTMLElement[] {
  const randomize = el("button", { type: "button", class: "fight-btn inv-btn", title: "Draw a grade, prefix and suffix, and roll the bonus stats again" }, "🎲 Randomize");
  randomize.addEventListener("click", onRandomize);
  // U81: Add and Remove show only once a save is found (none without one)
  const add = el("button", { type: "button", class: "fight-btn inv-btn", hidden: "" }, "➕ Add to inventory");
  const remove = el("button", { type: "button", class: "fight-btn inv-btn", hidden: "" }, "➖ Remove from inventory");
  const box = el("div", { class: "fight-sim inv-actions" }, randomize, add, remove);
  const pick = pickOf(id, cfg);

  const refresh = async () => {
    const s = await storedSave();
    if (!s) {
      add.hidden = true;
      remove.hidden = true;
      return;
    }
    const title = saveTitle(s.name);
    add.hidden = false;
    add.title = `Put this item (the rolled one below) in the inventory of ${title}`;
    const n = countPick(s.sv.raw.inventory, pick);
    remove.hidden = n === 0;
    remove.textContent = n > 1 ? `➖ Remove from inventory (${n})` : "➖ Remove from inventory";
    remove.title = `Take one of this item (this grade, ascension, prefix and suffix) out of the inventory of ${title}`;
  };

  const keep = (s: Stored, next: HeroOverlay, done: string) => {
    if (writeOverlay(s.name, next)) toast(done, "info");
    else toast("Your browser did not keep the change (site data blocked?).");
    void refresh();
  };

  add.addEventListener("click", async () => {
    const s = await storedSave();
    if (!s) return void refresh();
    const made = makeRolled(id, cfg, seed);
    if (!made) return toast("This item could not be made.");
    const check = craftCheck(s.sv.crafters, "equipment", id, cfg.asc, (c) => crafterName(c) ?? `crafter #${c}`);
    if (check && !check.ok && !skipCraftWarning()) {
      const r = await confirmDialog("You cannot craft this item yet, do you still want to add it to the inventory ?", check.why, "Don't show again");
      if (!r.ok) return;
      if (r.optOut) setSkipCraftWarning(true);
    }
    keep(s, addToInventory(s.overlay, compactOf(made)), `Added to the inventory of ${saveTitle(s.name)}.`);
  });
  remove.addEventListener("click", async () => {
    const s = await storedSave();
    if (!s) return void refresh();
    const next = removeFromInventory(s.overlay, s.raw.inventory, pick);
    if (next === s.overlay) return void refresh();
    keep(s, next, `Removed from the inventory of ${saveTitle(s.name)}.`);
  });
  void refresh();
  return [box];
}
