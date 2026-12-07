/**
 * U80: an equipment page's item and the save's inventory. The page's configuration (grade, ascension, prefix, suffix)
 * makes one item, its bonus stats rolled with a seed (1 until Randomize); "Add to inventory" puts that item in the
 * inventory of the save kept in this browser, "Remove from inventory" takes one of it out (same id, grade, ascension,
 * prefix and suffix: any rolled stats). Both go to the save's overlay (hero-overlay.ts, save-edits.ts), never to the
 * file, so the save viewer and the tools see them and Reset… stays possible.
 *
 * Before adding, the save's crafters are checked (save-edits craftCheck: the item's crafter at the item level, and at
 * the ascension); when they can't make it the visitor confirms ("Don't show again" remembers the answer).
 */
import { decodeSaveText, EQUIP_BONUS, parseSave, type Save } from "../tools/save.ts";
import { el, fmt, toast } from "./dom.ts";
import { compactOf } from "./hero-gear.ts";
import { applyOverlay, type HeroOverlay, readOverlay, writeOverlay } from "./hero-overlay.ts";
import { addToInventory, craftCheck, countPick, type ItemPick, removeFromInventory, saveTitle, setSkipCraftWarning, skipCraftWarning } from "./save-edits.ts";
import { getSave } from "./save-store.ts";
import { DEFAULT_GRADE, equipmentAt, type ItemConfig } from "./wiki-config.ts";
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

/** The "Rolled item" section's content: one chip per stat. */
export function rolledItem(id: number, cfg: ItemConfig, seed: number): HTMLElement | null {
  const lines = rolledLines(makeRolled(id, cfg, seed));
  if (!lines.length) return null;
  return el("ul", { class: "rolled-stats", "aria-label": "Stats of the rolled item" }, ...lines.map((t) => el("li", {}, t)));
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
  const randomize = el("button", { type: "button", class: "fight-btn inv-btn", title: "Roll the bonus stats again" }, "🎲 Randomize");
  randomize.addEventListener("click", onRandomize);
  const add = el("button", { type: "button", class: "fight-btn inv-btn", disabled: "", title: "Reading your save…" }, "➕ Add to inventory");
  const remove = el("button", { type: "button", class: "fight-btn inv-btn", hidden: "" }, "➖ Remove from inventory");
  const box = el("div", { class: "fight-sim inv-actions" }, randomize, add, remove);
  const pick = pickOf(id, cfg);

  const refresh = async () => {
    const s = await storedSave();
    if (!s) {
      add.disabled = true;
      add.title = "Open a save first (the Save menu): the item goes to its inventory";
      remove.hidden = true;
      return;
    }
    const title = saveTitle(s.name);
    add.disabled = false;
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
