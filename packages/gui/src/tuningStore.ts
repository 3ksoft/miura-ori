// Persisted tuning overrides (localStorage) — survives page reload / HMR.
// Each override stores the default value it was created from; if tuning.ts changes, code wins.

const KEY = "miura.tuning";

type Tree = Record<string, unknown>;
type Entry = { value: unknown; base: unknown };

export function getPath(obj: Tree, path: string): unknown {
  let o: unknown = obj;
  for (const k of path.split(".")) {
    if (o === null || typeof o !== "object") return undefined;
    o = (o as Tree)[k];
  }
  return o;
}

export function setPath(obj: Tree, path: string, value: unknown): void {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = o[k] as Tree;
  o[keys[keys.length - 1]!] = value;
}

export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function read(): Record<string, Entry> {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Record<string, Entry>) : {};
  } catch {
    return {};
  }
}

function write(data: Record<string, Entry>): void {
  try {
    if (Object.keys(data).length > 0) localStorage.setItem(KEY, JSON.stringify(data));
    else localStorage.removeItem(KEY);
  } catch {
    // Private window or blocked storage — changes remain in memory until reload.
  }
}

export function applyStoredTuning(target: Tree, defaults: Tree): void {
  const stored = read();
  let dropped = false;
  for (const [path, e] of Object.entries(stored)) {
    const def = getPath(defaults, path);
    if (def === undefined || !sameValue(def, e.base) || typeof def !== typeof e.value) {
      delete stored[path];
      dropped = true;
      continue;
    }
    setPath(target, path, structuredClone(e.value));
  }
  if (dropped) write(stored);
}

export function saveTuning(paths: readonly string[], current: Tree, defaults: Tree): void {
  const out: Record<string, Entry> = {};
  for (const p of paths) {
    const v = getPath(current, p);
    const d = getPath(defaults, p);
    if (!sameValue(v, d)) out[p] = { value: v, base: d };
  }
  write(out);
}
