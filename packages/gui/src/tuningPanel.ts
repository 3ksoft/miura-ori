// Panel strojenia (F2), przeniesiony z bosho-rush: każda liczba z TUNING jako suwak z polem.
// Zmiany zostają w przeglądarce (tuningStore), „Copy” kopiuje listę zmian do schowka.
// Podpowiedzi to komentarze z tuning.ts (źródło wczytane jako tekst).
import { TUNING, TUNING_DEFAULTS } from "./tuning";
import tuningSource from "./tuning.ts?raw";
import { getPath, sameValue, saveTuning, setPath } from "./tuningStore";

type Apply = "engine" | "rebuild";

const APPLY: Record<string, Apply> = {
  "solver.substeps": "engine",
  "solver.iterations": "engine",
  "solver.jacobiRelaxation": "engine",
  "solver.chebyshevRho": "engine",
  "solver.chebyshevDelay": "engine",
  "solver.maxFoldRate": "engine",
  "solver.maxAngleRateDeg": "engine",
  "paper.bevelWidth": "rebuild",
  "paper.stretchCompliance": "engine",
  "paper.flatCompliance": "engine",
  "paper.creaseCompliance": "engine",
  "paper.damping": "engine",
  "paper.angularDrag": "engine",
  "paper.maxAngularAccel": "engine",
  "collision.enabled": "engine",
  "collision.thicknessOverride": "engine",
  "collision.exclusionUvOverride": "engine",
  "collision.friction": "engine",
  "world.tableGravity": "engine",
  "world.freeGravity": "engine",
  "world.floorY": "engine",
  "world.floorFriction": "engine",
  "debug.showWireframe": "engine",
  "debug.showMetrics": "engine",
};

const BADGE: Partial<Record<Apply, [string, string]>> = {
  rebuild: ["↻", "Rebuilds the mesh automatically with the new geometry"],
};

const OPTIONS: Record<string, readonly string[]> = {};

const RANGE: Record<string, [number, number, number]> = {
  "solver.substeps": [1, 24, 1],
  "solver.iterations": [2, 32, 1],
  "solver.jacobiRelaxation": [0.2, 1.5, 0.05],
  "solver.chebyshevRho": [0, 0.99, 0.01],
  "solver.chebyshevDelay": [0, 8, 1],
  "solver.maxFoldRate": [0.05, 3.0, 0.05],
  "solver.maxAngleRateDeg": [15, 720, 15],
  "paper.bevelWidth": [0.0005, 0.02, 0.0005],
  "paper.stretchCompliance": [0, 100, 0.5],
  "paper.flatCompliance": [0, 100, 0.5],
  "paper.creaseCompliance": [0, 100, 0.5],
  "paper.damping": [0, 30, 0.25],
  "paper.angularDrag": [0, 30, 1],
  "paper.maxAngularAccel": [0, 500, 5],
  "collision.thicknessOverride": [0, 0.02, 0.0005],
  "collision.exclusionUvOverride": [0, 0.1, 0.002],
  "collision.friction": [0, 1, 0.05],
  "world.tableGravity": [0, 200, 2],
  "world.freeGravity": [0, 200, 2],
  "world.floorY": [-0.05, 0.05, 0.001],
  "world.floorFriction": [0, 1, 0.05],
};

const UI_KEY = "miura.tuningUi";

type Leaf = { path: string; section: string; key: string; def: unknown };
type Row = { leaf: Leaf; el: HTMLElement; show: (v: unknown) => void; shown: string };

export type TuningHooks = {
  /** Apply solver/paper/collision/debug params live to engine + UI. */
  engine: () => void;
  /** Rebuild current mesh geometry (e.g. bevelWidth changed). */
  rebuild: () => void;
  /** Reset simulation to flat rest pose. */
  reset: () => void;
  /** Display brief floating toast message. */
  toast: (text: string) => void;
};

export class TuningPanel {
  private root: HTMLElement;
  private toggleBtn: HTMLElement;
  private countEl: HTMLElement;
  private rows = new Map<string, Row>();
  private sections = new Map<string, { el: HTMLDetailsElement; count: HTMLElement; rows: Row[] }>();
  private readonly leaves: Leaf[];
  private timers = new Map<Apply, number>();
  private saveTimer = 0;
  private pollTimer = 0;
  private ui: { open: boolean; sections: string[] };
  private onKeyDown: (e: KeyboardEvent) => void;

  constructor(private hooks: TuningHooks) {
    this.leaves = listLeaves();
    this.ui = readUi();
    const docs = parseDocs(tuningSource);

    this.root = el("div", { id: "tuning", "data-ui": "" });
    const head = el("div", { class: "head" });
    this.countEl = el("span", { class: "count" });
    const copy = button("Copy", "Copy changed values (to paste into tuning.ts)", () => this.copy());
    const reset = button("Reset", "Reset everything to tuning.ts defaults", () => this.resetAll());
    const close = button("×", "Hide (F2)", () => this.setOpen(false));
    head.append(el("b", {}, "Tuning"), this.countEl, copy, reset, close);

    const filter = el("input", {
      class: "filter",
      type: "search",
      placeholder: "filter…",
      spellcheck: "false",
    }) as HTMLInputElement;
    filter.addEventListener("input", () => this.filter(filter.value.trim().toLowerCase()));
    filter.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        filter.value = "";
        this.filter("");
        filter.blur();
      }
    });

    const body = el("div", { class: "body" });
    for (const leaf of this.leaves) {
      let sec = this.sections.get(leaf.section);
      if (!sec) {
        const det = el("details", { class: "sec" }) as HTMLDetailsElement;
        det.open = this.ui.sections.includes(leaf.section);
        const count = el("span", { class: "n" });
        const summary = el("summary", { title: docs.get(leaf.section) ?? "" }, leaf.section);
        summary.append(count);
        det.append(summary);
        det.addEventListener("toggle", () => {
          const open = new Set(this.ui.sections);
          if (det.open) open.add(leaf.section);
          else open.delete(leaf.section);
          this.ui.sections = [...open];
          writeUi(this.ui);
        });
        sec = { el: det, count, rows: [] };
        this.sections.set(leaf.section, sec);
        body.append(det);
      }
      const row = this.makeRow(leaf, docs.get(leaf.path) ?? "");
      sec.rows.push(row);
      sec.el.append(row.el);
      this.rows.set(leaf.path, row);
    }

    const foot = el("div", { class: "foot" });
    foot.append(
      button("Apply now", "Push all tuning values to GPU solver immediately", () => hooks.engine()),
      button("Reset sheet", "Reset mesh to flat state", () => hooks.reset()),
    );
    this.root.append(head, filter, body, foot);

    this.toggleBtn = el("button", { id: "tuning-toggle", "data-ui": "", title: "Tuning panel (F2)" }, "⚙ Tuning");
    this.toggleBtn.addEventListener("click", () => this.setOpen(true));
    document.body.append(this.root, this.toggleBtn);

    // Keep keyboard shortcuts free for the origami viewport.
    this.root.addEventListener("pointerup", (e) => {
      const t = e.target as HTMLElement;
      if (t instanceof HTMLButtonElement || (t instanceof HTMLInputElement && (t.type === "range" || t.type === "checkbox"))) {
        setTimeout(() => t.blur(), 0);
      }
    });
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "F2") return;
      e.preventDefault();
      this.setOpen(!this.ui.open);
    };
    window.addEventListener("keydown", this.onKeyDown, true);
    this.pollTimer = window.setInterval(() => this.pollExternal(), 500);

    this.updateCounts();
    this.setOpen(this.ui.open);
  }

  destroy(): void {
    window.removeEventListener("keydown", this.onKeyDown, true);
    clearInterval(this.pollTimer);
    clearTimeout(this.saveTimer);
    for (const id of this.timers.values()) clearTimeout(id);
    this.timers.clear();
    this.root.remove();
    this.toggleBtn.remove();
    document.body.classList.remove("tuning-open");
  }

  toggle(): void {
    this.setOpen(!this.ui.open);
  }

  private setOpen(open: boolean): void {
    this.ui.open = open;
    writeUi(this.ui);
    this.root.classList.toggle("hidden", !open);
    this.toggleBtn.classList.toggle("hidden", open);
    document.body.classList.toggle("tuning-open", open);
  }

  private makeRow(leaf: Leaf, doc: string): Row {
    const rowEl = el("div", { class: "row" });
    const label = el("label", { title: `${leaf.path}${doc ? `\n\n${doc}` : ""}` }, leaf.key);
    const kind = APPLY[leaf.path];
    const badge = kind ? BADGE[kind] : undefined;
    if (badge) label.append(el("i", { class: "badge", title: badge[1] }, badge[0]));
    const undo = button("↺", `Back to ${fmtValue(leaf.def)} (tuning.ts)`, () => this.set(leaf.path, structuredClone(leaf.def)));
    undo.classList.add("undo");
    rowEl.append(label);
    let show: (v: unknown) => void;
    const def = leaf.def;
    if (typeof def === "boolean") {
      const box = el("input", { type: "checkbox" }) as HTMLInputElement;
      box.addEventListener("change", () => this.set(leaf.path, box.checked));
      rowEl.append(box, el("span"));
      show = (v) => {
        box.checked = v as boolean;
      };
    } else if (typeof def === "string") {
      const sel = el("select") as HTMLSelectElement;
      for (const o of OPTIONS[leaf.path] ?? [def]) sel.append(el("option", { value: o }, o));
      sel.addEventListener("change", () => {
        this.set(leaf.path, sel.value);
        sel.blur();
      });
      sel.classList.add("wide");
      rowEl.append(sel);
      show = (v) => {
        sel.value = v as string;
      };
    } else if (Array.isArray(def)) {
      const box = el("div", { class: "wide multi" });
      const fields = def.map((_, k) =>
        numberField((x) => {
          const next = [...(getPath(TUNING as unknown as Record<string, unknown>, leaf.path) as number[])];
          next[k] = x;
          this.set(leaf.path, next);
        }),
      );
      box.append(...fields);
      rowEl.append(box);
      show = (v) => (v as number[]).forEach((x, k) => (fields[k]!.value = fmtNumber(x)));
    } else {
      const [min, max, step] = rangeFor(leaf.path, def as number);
      const range = el("input", { type: "range", min: String(min), max: String(max), step: String(step) }) as HTMLInputElement;
      const field = numberField((x) => this.set(leaf.path, x));
      range.addEventListener("input", () => this.set(leaf.path, snap(Number(range.value), step)));
      rowEl.append(range, field);
      show = (v) => {
        const x = v as number;
        if (x > Number(range.max)) range.max = String(niceCeil(x * 1.5));
        if (x < Number(range.min)) range.min = String(x < 0 ? -niceCeil(-x * 1.5) : 0);
        range.value = String(x);
        if (document.activeElement !== field) field.value = fmtNumber(x);
      };
    }
    rowEl.append(undo);
    const row: Row = { leaf, el: rowEl, show, shown: "" };
    this.display(row);
    return row;
  }

  private display(row: Row): void {
    const v = getPath(TUNING as unknown as Record<string, unknown>, row.leaf.path);
    row.shown = JSON.stringify(v);
    row.show(v);
    row.el.classList.toggle("changed", !sameValue(v, row.leaf.def));
  }

  private set(path: string, value: unknown): void {
    const row = this.rows.get(path)!;
    const t = TUNING as unknown as Record<string, unknown>;
    if (sameValue(getPath(t, path), value)) return;
    setPath(t, path, value);
    this.display(row);
    this.updateCounts();
    this.saveLater();
    this.applyLater(APPLY[path] ?? "engine");
  }

  private applyLater(kind: Apply): void {
    clearTimeout(this.timers.get(kind));
    const delay = kind === "rebuild" ? 220 : 40;
    this.timers.set(
      kind,
      window.setTimeout(() => {
        this.timers.delete(kind);
        if (kind === "rebuild") this.hooks.rebuild();
        else this.hooks.engine();
      }, delay),
    );
  }

  private saveLater(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(
      () =>
        saveTuning(
          this.leaves.map((l) => l.path),
          TUNING as unknown as Record<string, unknown>,
          TUNING_DEFAULTS as unknown as Record<string, unknown>,
        ),
      250,
    );
  }

  private pollExternal(): void {
    let changed = false;
    const t = TUNING as unknown as Record<string, unknown>;
    for (const row of this.rows.values()) {
      if (JSON.stringify(getPath(t, row.leaf.path)) === row.shown) continue;
      this.display(row);
      changed = true;
    }
    if (!changed) return;
    this.updateCounts();
    this.saveLater();
    this.hooks.engine();
  }

  private changedLeaves(): Leaf[] {
    const t = TUNING as unknown as Record<string, unknown>;
    return this.leaves.filter((l) => !sameValue(getPath(t, l.path), l.def));
  }

  private updateCounts(): void {
    const n = this.changedLeaves().length;
    this.countEl.textContent = n > 0 ? `${n} changed` : "";
    this.toggleBtn.textContent = n > 0 ? `⚙ Tuning · ${n}` : "⚙ Tuning";
    for (const sec of this.sections.values()) {
      const k = sec.rows.filter((r) => r.el.classList.contains("changed")).length;
      sec.count.textContent = k > 0 ? String(k) : "";
    }
  }

  private filter(q: string): void {
    for (const sec of this.sections.values()) {
      let any = false;
      for (const r of sec.rows) {
        const hit = !q || r.leaf.path.toLowerCase().includes(q);
        r.el.classList.toggle("hidden", !hit);
        any ||= hit;
      }
      sec.el.classList.toggle("hidden", !any);
      sec.el.open = q ? any : this.ui.sections.includes(sec.rows[0]!.leaf.section);
    }
  }

  private copy(): void {
    const list = this.changedLeaves();
    if (list.length === 0) return this.hooks.toast("Nothing changed — tuning.ts defaults everywhere");
    const t = TUNING as unknown as Record<string, unknown>;
    const text = [
      `// miura-ori tuning: ${list.length} changed (value  // tuning.ts)`,
      ...list.map((l) => `${l.path}: ${fmtValue(getPath(t, l.path))}  // ${fmtValue(l.def)}`),
    ].join("\n");
    navigator.clipboard.writeText(text).then(
      () => this.hooks.toast(`Copied ${list.length} changed value${list.length > 1 ? "s" : ""}`),
      () => {
        console.log(text);
        this.hooks.toast("Clipboard blocked — printed to console");
      },
    );
  }

  private resetAll(): void {
    const list = this.changedLeaves();
    if (list.length === 0) return;
    const t = TUNING as unknown as Record<string, unknown>;
    for (const l of list) {
      setPath(t, l.path, structuredClone(l.def));
      this.display(this.rows.get(l.path)!);
    }
    this.updateCounts();
    this.saveLater();
    const kinds = new Set(list.map((l) => APPLY[l.path] ?? "engine"));
    for (const k of kinds) this.applyLater(k);
    this.hooks.toast(`Reset ${list.length} value${list.length > 1 ? "s" : ""} to tuning.ts`);
  }
}

function listLeaves(): Leaf[] {
  const general: Leaf[] = [];
  const nested: Leaf[] = [];
  for (const [k, v] of Object.entries(TUNING_DEFAULTS)) {
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v)) nested.push({ path: `${k}.${k2}`, section: k, key: k2, def: v2 });
    } else general.push({ path: k, section: "general", key: k, def: v });
  }
  return [...general, ...nested];
}

function parseDocs(src: string): Map<string, string> {
  const docs = new Map<string, string>();
  let section = "";
  let buf: string[] = [];
  let inBlock = false;
  for (const raw of src.split("\n")) {
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (inBlock || line.startsWith("/*")) {
      inBlock = !line.endsWith("*/");
      const text = line
        .replace(/^\/\*\*?/, "")
        .replace(/\*\/$/, "")
        .replace(/^\*\s?/, "")
        .trim();
      if (text) buf.push(text);
      continue;
    }
    if (line.startsWith("//")) {
      buf.push(line.replace(/^\/\/\s?/, ""));
      continue;
    }
    const m = /^(\w+):/.exec(line);
    if (m && indent === 2) {
      if (line.endsWith("{")) section = m[1]!;
      if (buf.length > 0) docs.set(m[1]!, buf.join(" "));
    } else if (m && indent === 4 && section && buf.length > 0) {
      docs.set(`${section}.${m[1]}`, buf.join(" "));
    }
    buf = [];
  }
  return docs;
}

function rangeFor(path: string, def: number): [number, number, number] {
  const r = RANGE[path];
  if (r) return r;
  if (def === 0) return [0, 1, 0.01];
  const max = niceCeil(Math.abs(def) * 3);
  const step = niceStep(max / 400);
  return def < 0 ? [-max, 0, step] : [0, max, step];
}

function niceCeil(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => m <= s + 1e-9) ?? 10) * p;
}

function niceStep(x: number): number {
  const p = 10 ** Math.floor(Math.log10(x));
  const m = x / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

const snap = (v: number, step: number) => Number((Math.round(v / step) * step).toPrecision(10));
const fmtNumber = (v: number) => String(Number(v.toPrecision(5)));
const fmtValue = (v: unknown): string =>
  typeof v === "number" ? fmtNumber(v) : Array.isArray(v) ? `[${v.map(fmtValue).join(", ")}]` : typeof v === "string" ? `"${v}"` : String(v);

function numberField(onCommit: (x: number) => void): HTMLInputElement {
  const f = el("input", { type: "text", inputmode: "decimal", spellcheck: "false" }) as HTMLInputElement;
  let before = "";
  f.addEventListener("focus", () => {
    before = f.value;
    f.select();
  });
  const commit = () => {
    const x = Number(f.value.replace(",", "."));
    if (f.value.trim() !== "" && Number.isFinite(x)) {
      onCommit(x);
      f.value = fmtNumber(x);
    } else f.value = before;
  };
  f.addEventListener("change", commit);
  f.addEventListener("keydown", (e) => {
    if (e.key === "Enter") f.blur();
    if (e.key === "Escape") {
      f.value = before;
      f.blur();
    }
  });
  return f;
}

function button(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", { title }, text) as HTMLButtonElement;
  b.addEventListener("click", onClick);
  return b;
}

function el(tag: string, attrs: Record<string, string> = {}, text?: string): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function readUi(): { open: boolean; sections: string[] } {
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (raw) return JSON.parse(raw) as { open: boolean; sections: string[] };
  } catch {
    // No storage available — default closed.
  }
  return { open: false, sections: ["paper", "collision"] };
}

function writeUi(ui: { open: boolean; sections: string[] }): void {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {
    // Ignore storage errors.
  }
}
