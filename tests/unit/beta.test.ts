import { describe, expect, it } from "vitest";
import {
  betaVersion,
  consentKey,
  diagnosticKey,
  diagnostics,
  exportDiagnostics,
  purgeDiagnostics,
  readConsent,
  record,
  retentionMs,
  saveConsent,
} from "../../apps/web/src/beta/state.ts";
import { SyncWaiting } from "../../apps/web/src/account/sync-client.ts";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}
const now = Date.UTC(2026, 11, 20);
describe("device beta consent and minimized diagnostics", () => {
  it("defaults off, independently opts in and stops immediately after withdrawal", () => {
    const store = memory();
    store.setItem("learning-record", "preserve");
    expect(record(store, "rendering", "unexpected", now)).toBe(false);
    saveConsent(store, true, false, now);
    expect(readConsent(store, now)).toMatchObject({
      participating: true,
      diagnostics: false,
    });
    expect(record(store, "search", "unavailable", now)).toBe(false);
    saveConsent(store, true, true, now);
    expect(record(store, "search", "unavailable", now)).toBe(true);
    expect(record(store, "search", "unavailable", now + 1000)).toBe(true);
    expect(diagnostics(store, now + 1000)).toEqual([
      {
        id: "search:unavailable",
        category: "search",
        code: "unavailable",
        firstAt: now,
        lastAt: now + 1000,
        count: 2,
      },
    ]);
    saveConsent(store, false, true, now + 2000);
    expect(readConsent(store, now + 2000)).toMatchObject({
      participating: false,
      diagnostics: false,
      version: betaVersion,
    });
    expect(store.getItem(diagnosticKey)).toBeNull();
    expect(record(store, "search", "unavailable", now + 2000)).toBe(false);
    expect(store.getItem("learning-record")).toBe("preserve");
  });
  it("rejects hostile categories and strips unknown data from imported stored records", () => {
    const store = memory();
    saveConsent(store, true, true, now);
    expect(
      record(
        store,
        "authentication",
        "https://example.invalid/?email=student@example.invalid",
        now,
      ),
    ).toBe(false);
    expect(record(store, "__proto__" as "rendering", "unexpected", now)).toBe(
      false,
    );
    store.setItem(
      diagnosticKey,
      JSON.stringify([
        {
          category: "rendering",
          code: "unexpected",
          id: "student@example.invalid",
          url: "/login?token=private",
          stack: "private answer",
          firstAt: now,
          lastAt: now,
          count: 1,
        },
      ]),
    );
    const output = JSON.stringify(exportDiagnostics(store, now));
    expect(output).toContain("rendering:unexpected");
    for (const forbidden of [
      "student@example",
      "token=",
      "private answer",
      "url",
      "stack",
    ])
      expect(output).not.toContain(forbidden);
    purgeDiagnostics(store, now + retentionMs);
    expect(store.getItem(diagnosticKey)).toBeNull();
  });
  it("fails closed for version mismatch, invalid state and unavailable storage", () => {
    const store = memory();
    store.setItem(
      consentKey,
      JSON.stringify({
        version: 999,
        participating: true,
        diagnostics: true,
        changedAt: now,
      }),
    );
    expect(readConsent(store, now).diagnostics).toBe(false);
    expect(record(store, "rendering", "unexpected", now)).toBe(false);
    const broken = {
      ...store,
      getItem: () => {
        throw new Error("storage denied");
      },
    };
    expect(readConsent(broken, now).participating).toBe(false);
    expect(record(broken, "rendering", "unexpected", now)).toBe(false);
  });
  it("honors Retry-After and bounds invalid or extreme values", () => {
    expect(new SyncWaiting("30", now).until).toBe(now + 30_000);
    expect(
      new SyncWaiting(new Date(now + 60_000).toUTCString(), now).until,
    ).toBe(now + 60_000);
    expect(new SyncWaiting("invalid", now).until).toBe(now + 30_000);
    expect(new SyncWaiting("9999999", now).until).toBe(now + 86400000);
  });
});
