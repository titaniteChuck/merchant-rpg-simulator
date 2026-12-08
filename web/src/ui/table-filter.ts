/**
 * U81: value filters in a list's column headers (the wiki's item lists). A filterable column gets a "▾" button in its
 * header cell, after the sort button; it opens a dropdown of the column's values, each a checkbox with its count, and
 * "All". Unticking values hides their rows; a column with a filter on marks its button (aria-pressed, `.tf-on`).
 *
 * The dropdown lives in <body> (fixed, under its header cell), so it stays open while the list redraws its table on
 * each change; Escape, a click outside or the button again closes it. The state is plain data (`Filters`: per column,
 * the values shown; no entry = all), kept by the list (list-state.ts) and set from a link (`?origin=…`).
 */
import { el, fmt } from "./dom.ts";
import type { Row } from "./dom.ts";

/** Per column key, the values shown (a column with no entry shows every value). */
export type Filters = Record<string, string[]>;

/** A filterable column: its key, header label (for the dropdown's name) and the value a row has in it. */
export interface FilterColumn {
  key: string;
  label: string;
  value: (r: Row) => string;
}

/** The rows every filter lets through. */
export function applyFilters(rows: Row[], cols: FilterColumn[], f: Filters): Row[] {
  const on = cols.filter((c) => Array.isArray(f[c.key]));
  if (!on.length) return rows;
  const sets = on.map((c) => [c, new Set(f[c.key])] as const);
  return rows.filter((r) => sets.every(([c, s]) => s.has(c.value(r))));
}

/** A column's values with their row counts, in first-seen order sorted by name ("" last, as "–"). */
export function columnValues(rows: Row[], c: FilterColumn): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const v = c.value(r);
    m.set(v, (m.get(v) ?? 0) + 1);
  }
  return [...m.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, undefined, { numeric: true })));
}

/**
 * The filters after one value is ticked or unticked: every value ticked drops the column's entry (no filter); the
 * first untick starts from all the column's values.
 */
export function toggleValue(f: Filters, key: string, all: string[], value: string, on: boolean): Filters {
  const cur = new Set(f[key] ?? all);
  if (on) cur.add(value);
  else cur.delete(value);
  const next = { ...f };
  if (all.every((v) => cur.has(v))) delete next[key];
  else next[key] = all.filter((v) => cur.has(v));
  return next;
}

/** The filters with a column back to all its values (true) or none (false). */
export function setAll(f: Filters, key: string, on: boolean): Filters {
  const next = { ...f };
  if (on) delete next[key];
  else next[key] = [];
  return next;
}

/** Filters read back from storage or a link: arrays of strings only. */
export function cleanFilters(v: unknown): Filters {
  const out: Filters = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, a] of Object.entries(v as Record<string, unknown>)) if (Array.isArray(a)) out[k] = a.filter((x) => typeof x === "string");
  return out;
}

let openBox: { box: HTMLElement; key: string; close: () => void } | null = null;

/**
 * Puts a "▾" filter button in the header cell of each filterable column of a table built by dom.ts table() (`wrap`,
 * the same column order as `colKeys`). `all`: every row of the list (the values and counts); `get` / `set`: the list's
 * filters (set redraws the list, which calls this again on the new table: an open dropdown follows its new button).
 */
export function headerFilters(wrap: HTMLElement, colKeys: string[], cols: FilterColumn[], all: Row[], get: () => Filters, set: (f: Filters) => void): void {
  const ths = wrap.querySelectorAll<HTMLTableCellElement>("thead th");
  for (const c of cols) {
    const th = ths[colKeys.indexOf(c.key)];
    if (!th) continue;
    const active = Array.isArray(get()[c.key]);
    const btn = el("button", { type: "button", class: `tf-btn${active ? " tf-on" : ""}`, "aria-haspopup": "true", "aria-expanded": "false",
      "aria-pressed": String(active), "aria-label": `Filter ${c.label}`, title: active ? `${c.label}: some values hidden` : `Filter by ${c.label}` }, "▾");
    th.classList.add("tf-th");
    th.append(btn);
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (openBox?.key === c.key) return openBox.close();
      open(btn, c, all, get, set);
    });
    // the list redrew while this column's dropdown was open: it follows the new button
    if (openBox?.key === c.key) {
      btn.setAttribute("aria-expanded", "true");
      place(openBox.box, btn);
      fill(openBox.box, c, all, get, set);
    }
  }
}

function place(box: HTMLElement, btn: HTMLElement): void {
  const r = btn.getBoundingClientRect?.();
  if (!r) return;
  const w = Math.min(280, window.innerWidth - 16);
  box.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  box.style.top = `${r.bottom + 4}px`;
  box.style.width = `${w}px`;
  box.style.maxHeight = `${Math.max(160, window.innerHeight - r.bottom - 16)}px`;
}

function fill(box: HTMLElement, c: FilterColumn, all: Row[], get: () => Filters, set: (f: Filters) => void): void {
  const values = columnValues(all, c);
  const keys = values.map(([v]) => v);
  const shown = get()[c.key];
  const isOn = (v: string) => !shown || shown.includes(v);
  const allBox = el("input", { type: "checkbox" }) as HTMLInputElement;
  allBox.checked = !shown;
  allBox.indeterminate = Boolean(shown && shown.length && shown.length < keys.length);
  allBox.addEventListener("change", () => set(setAll(get(), c.key, allBox.checked)));
  const items = values.map(([v, n]) => {
    const cb = el("input", { type: "checkbox", value: v }) as HTMLInputElement;
    cb.checked = isOn(v);
    cb.addEventListener("change", () => set(toggleValue(get(), c.key, keys, v, cb.checked)));
    return el("label", { class: "tf-opt" }, cb, el("span", { class: "tf-val" }, v || "–"), el("span", { class: "tf-n muted small" }, fmt.format(n)));
  });
  // the focused box stays focused across the redraw a change makes
  const a = document.activeElement as HTMLInputElement | null;
  const focused = a && box.contains(a) ? (a.value === "on" && !a.closest(".tf-opt:not(.tf-all)") ? "\u0000all" : a.value) : null;
  box.replaceChildren(el("label", { class: "tf-opt tf-all" }, allBox, el("span", { class: "tf-val" }, "All")), ...items);
  if (focused !== null) {
    const again = focused === "\u0000all" ? allBox : [...box.querySelectorAll<HTMLInputElement>(".tf-opt:not(.tf-all) input")].find((x) => x.value === focused);
    again?.focus();
  }
}

function open(btn: HTMLElement, c: FilterColumn, all: Row[], get: () => Filters, set: (f: Filters) => void): void {
  openBox?.close();
  const box = el("div", { class: "tf-box", role: "group", "aria-label": `${c.label} values` });
  const onDoc = (e: Event) => {
    const t = e.target as Element | null;
    if (!box.contains(t) && !t?.closest?.(".tf-btn")) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      const b = document.querySelector<HTMLElement>(".tf-btn[aria-expanded='true']");
      close();
      b?.focus();
    }
  };
  const onMove = () => {
    const b = [...document.querySelectorAll<HTMLElement>(".tf-btn")].find((x) => x.getAttribute("aria-expanded") === "true");
    if (b) place(box, b);
  };
  const close = () => {
    box.remove();
    document.removeEventListener("click", onDoc, true);
    document.removeEventListener("keydown", onKey);
    removeEventListener("scroll", onMove, true);
    removeEventListener("resize", onMove);
    document.querySelectorAll(".tf-btn[aria-expanded='true']").forEach((b) => b.setAttribute("aria-expanded", "false"));
    if (openBox?.box === box) openBox = null;
  };
  openBox = { box, key: c.key, close };
  fill(box, c, all, get, set);
  document.body.append(box);
  btn.setAttribute("aria-expanded", "true");
  place(box, btn);
  document.addEventListener("click", onDoc, true);
  document.addEventListener("keydown", onKey);
  addEventListener("scroll", onMove, true);
  addEventListener("resize", onMove);
  box.querySelector<HTMLInputElement>("input")?.focus();
}

/** Closes an open dropdown (the page changed). */
export const closeFilters = (): void => openBox?.close();
