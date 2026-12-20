export const betaVersion = 1;
export const consentKey = "project-everyone:beta-consent";
export const diagnosticKey = "project-everyone:beta-diagnostics";
export const retentionMs = 30 * 24 * 60 * 60 * 1000;

const events = {
  rendering: ["unexpected"],
  reference: ["unavailable"],
  grading: ["unavailable"],
  search: ["unavailable"],
  offline: ["unavailable", "integrity", "quota"],
  storage: ["quota", "unavailable"],
  synchronization: ["conflict", "waiting", "unavailable"],
  authentication: ["unavailable"],
  integrity: ["mismatch"],
  accessibility: ["reported"],
} as const;
export type Category = keyof typeof events;
type Consent = {
  version: number;
  participating: boolean;
  diagnostics: boolean;
  changedAt: number;
};
type Diagnostic = {
  id: string;
  category: Category;
  code: string;
  firstAt: number;
  lastAt: number;
  count: number;
};
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const initial: Consent = {
  version: betaVersion,
  participating: false,
  diagnostics: false,
  changedAt: 0,
};

function read(store: Store, key: string): unknown {
  try {
    return JSON.parse(store.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function time(value: unknown, now: number): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= now
  );
}
export function readConsent(store: Store, now = Date.now()): Consent {
  const saved = read(store, consentKey);
  if (
    !object(saved) ||
    saved.version !== betaVersion ||
    typeof saved.participating !== "boolean" ||
    typeof saved.diagnostics !== "boolean" ||
    !time(saved.changedAt, now)
  )
    return { ...initial };
  return {
    version: betaVersion,
    participating: saved.participating,
    diagnostics: saved.participating && saved.diagnostics,
    changedAt: saved.changedAt,
  };
}
export function saveConsent(
  store: Store,
  participating: boolean,
  diagnostics: boolean,
  now = Date.now(),
): Consent {
  const next = {
    version: betaVersion,
    participating,
    diagnostics: participating && diagnostics,
    changedAt: now,
  };
  store.setItem(consentKey, JSON.stringify(next));
  if (!next.diagnostics) store.removeItem(diagnosticKey);
  return next;
}
function allowed(category: unknown, code: unknown): category is Category {
  return (
    typeof category === "string" &&
    Object.hasOwn(events, category) &&
    typeof code === "string" &&
    (events[category as Category] as readonly string[]).includes(code)
  );
}
export function diagnostics(store: Store, now = Date.now()): Diagnostic[] {
  if (!readConsent(store, now).diagnostics) return [];
  const saved = read(store, diagnosticKey);
  if (!Array.isArray(saved)) return [];
  const result = new Map<string, Diagnostic>();
  for (const row of saved.slice(0, 100)) {
    if (
      !object(row) ||
      !allowed(row.category, row.code) ||
      !time(row.firstAt, now) ||
      !time(row.lastAt, now) ||
      row.firstAt > row.lastAt ||
      now - row.firstAt >= retentionMs ||
      typeof row.count !== "number" ||
      !Number.isSafeInteger(row.count) ||
      row.count < 1 ||
      row.count > 1_000_000
    )
      continue;
    const category = row.category,
      code = String(row.code),
      id = `${category}:${code}`;
    if (result.has(id)) continue;
    result.set(id, {
      id,
      category,
      code,
      firstAt: row.firstAt,
      lastAt: row.lastAt,
      count: row.count,
    });
  }
  return [...result.values()].sort((a, b) => a.id.localeCompare(b.id));
}
export function record(
  store: Store,
  category: Category,
  code: string,
  now = Date.now(),
): boolean {
  // No exception text, URL, stack, identity or arbitrary metadata enters storage.
  if (!allowed(category, code) || !readConsent(store, now).diagnostics)
    return false;
  const rows = diagnostics(store, now);
  const id = `${category}:${code}`;
  const previous = rows.find((row) => row.id === id);
  if (previous) {
    previous.count = Math.min(1_000_000, previous.count + 1);
    previous.lastAt = now;
  } else rows.push({ id, category, code, firstAt: now, lastAt: now, count: 1 });
  try {
    store.setItem(diagnosticKey, JSON.stringify(rows));
    return true;
  } catch {
    return false;
  }
}
export function purgeDiagnostics(store: Store, now = Date.now()) {
  const rows = diagnostics(store, now);
  if (!rows.length) store.removeItem(diagnosticKey);
  else store.setItem(diagnosticKey, JSON.stringify(rows));
  return rows;
}
export function exportDiagnostics(store: Store, now = Date.now()) {
  return {
    version: betaVersion,
    scope: "local-beta",
    incidents: diagnostics(store, now),
  };
}
