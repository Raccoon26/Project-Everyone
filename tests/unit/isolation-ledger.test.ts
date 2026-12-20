import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { describe, it, expect } from "vitest";
import {
  initializeIsolationLedger,
  IsolationLedger,
  manualObservationFits,
  type RequestKind,
} from "../../tools/isolation-budget.ts";
import {
  createIsolationGateway,
  type RemoteRun,
} from "../../tools/isolation-gateway.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";

const origin = "https://project-everyone-dev27-validation.example.workers.dev";
const now = Date.now();
const sample = { at: now, requests: 0, reads: 0, writes: 0 };
function setup(profile: "Free" | "Paid" = "Free", approvedLimit = 100) {
  const directory = resolve("test-results/ledger");
  mkdirSync(directory, { recursive: true });
  const file = join(mkdtempSync(join(directory, "case-")), "budget.sqlite");
  initializeIsolationLedger(
    file,
    {
      accountId: projectCloudflareAccountId,
      origin,
      profile,
      approvedLimit,
      approvedReads: 1000,
      approvedWrites: 1000,
    },
    now,
  );
  return { file, ledger: new IsolationLedger(file, origin) };
}

describe("persistent request admission", () => {
  it("checks explicitly approved direct-browser provider deltas without treating them as client observations", () => {
    const before = { at: now, requests: 597, reads: 241, writes: 73 };
    const planned = { clients: 100, reads: 500, writes: 300 };
    const after = { at: now + 1000, requests: 847, reads: 249, writes: 77 };
    expect(manualObservationFits(before, after, planned)).toBe(true);
    expect(
      manualObservationFits(before, { ...after, requests: 898 }, planned),
    ).toBe(false);
    expect(
      manualObservationFits(before, { ...after, reads: 742 }, planned),
    ).toBe(false);
    expect(
      manualObservationFits(before, { ...after, requests: 590 }, planned),
    ).toBe(false);
    expect(
      manualObservationFits(before, { ...after, at: now - 1 }, planned),
    ).toBe(false);
  });
  it.each(["Free", "Paid"] as const)(
    "enforces the same approval in %s",
    (profile) => {
      const { file, ledger } = setup(profile);
      const { key } = ledger.reserve(
        "first",
        2,
        { reads: 10, writes: 10 },
        sample,
        now,
      );
      const seq = ledger.attempt("first", key, "authentication", now);
      ledger.complete("first", key, seq, "401", 0, 0, now);
      ledger.attempt("first", key, "retry", now);
      expect(() => ledger.attempt("first", key, "api", now)).toThrow();
      ledger.close();
      const reopened = new IsolationLedger(file, origin);
      expect(reopened.snapshot().state).toMatchObject({
        reserved: 6,
        observed: 2,
      });
      expect(() =>
        reopened.reserve(
          "first",
          2,
          { reads: 0, writes: 0 },
          { ...sample, requests: 2 },
          now,
        ),
      ).toThrow();
      expect(() =>
        reopened.attempt("first", "wrong-owner", "api", now),
      ).toThrow();
      expect(() =>
        reopened.reserve("late", 2, { reads: 0, writes: 0 }, sample, now),
      ).toThrow(/caught up/);
      expect(() =>
        reopened.reserve(
          "big",
          26,
          { reads: 0, writes: 0 },
          { ...sample, requests: 2 },
          now,
        ),
      ).toThrow();
      reopened.close();
    },
  );
  it("halts on stale, missing, backwards clock, provider ceiling or D1 overrun", () => {
    const { ledger } = setup();
    expect(() =>
      ledger.reserve(
        "stale",
        1,
        { reads: 0, writes: 0 },
        { ...sample, at: now - 300001 },
        now,
      ),
    ).toThrow();
    expect(() =>
      ledger.recordProvider({ ...sample, requests: NaN }, now),
    ).toThrow();
    expect(() => ledger.recordProvider(sample, now - 1)).toThrow();
    const { key } = ledger.reserve(
      "d1",
      1,
      { reads: 1, writes: 0 },
      sample,
      now,
    );
    const seq = ledger.attempt("d1", key, "api", now);
    expect(ledger.complete("d1", key, seq, "200", 2, 0, now)).toBe(false);
    expect(ledger.snapshot().state.blocked).toBe(true);
    ledger.close();
    const second = setup();
    expect(() =>
      second.ledger.reserve(
        "over",
        1,
        { reads: 0, writes: 0 },
        { ...sample, requests: 80 },
        now,
      ),
    ).toThrow();
    expect(second.ledger.snapshot().state.blocked).toBe(true);
    second.ledger.close();
  });
  it("refuses a corrupted ledger and retains a previous reservation across process termination", async () => {
    const { file, ledger } = setup();
    ledger.close();
    const module = new URL("../../tools/isolation-budget.ts", import.meta.url)
      .href;
    const source = `import { IsolationLedger } from ${JSON.stringify(module)};const l=new IsolationLedger(process.argv[1],${JSON.stringify(origin)});l.reserve(process.argv[2],15,{reads:0,writes:0},${JSON.stringify(sample)},${now});process.stdout.write('reserved');setInterval(()=>{},1000);`;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", source, file, "child"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    await new Promise<void>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => reject(Error(`child exited ${code}`)));
      child.stdout.once("data", () => {
        child.kill();
        resolve();
      });
    });
    const reopened = new IsolationLedger(file, origin);
    expect(reopened.snapshot().state.reserved).toBe(45);
    expect(() =>
      reopened.reserve("second", 15, { reads: 0, writes: 0 }, sample, now),
    ).toThrow();
    reopened.close();
    const db = new DatabaseSync(file);
    db.prepare("UPDATE ledger SET data='{}'").run();
    db.close();
    expect(() => new IsolationLedger(file, origin)).toThrow(/integrity/);
  });
  it("admits at most one of two concurrent process reservations", async () => {
    const { file, ledger } = setup();
    ledger.close();
    const module = new URL("../../tools/isolation-budget.ts", import.meta.url)
      .href;
    const source = `import { IsolationLedger } from ${JSON.stringify(module)};const l=new IsolationLedger(process.argv[1],${JSON.stringify(origin)});try{l.reserve(process.argv[2],15,{reads:0,writes:0},${JSON.stringify(sample)},${now});}catch{process.exitCode=1;}finally{l.close();}`;
    const launch = (id: string) =>
      new Promise<number | null>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--input-type=module", "-e", source, file, id],
          { stdio: "ignore" },
        );
        child.once("error", reject);
        child.once("exit", resolve);
      });
    expect((await Promise.all([launch("one"), launch("two")])).sort()).toEqual([
      0, 1,
    ]);
    const reopened = new IsolationLedger(file, origin);
    expect(reopened.snapshot().state.reserved).toBe(45);
    reopened.close();
  });
  it("routes redirected, failed and automatic resource requests through a bounded gate", async () => {
    const { ledger } = setup();
    const { key } = ledger.reserve(
      "gateway",
      5,
      { reads: 0, writes: 0 },
      sample,
      now,
    );
    const run: RemoteRun = {
      limit: 5,
      attempt: (kind: RequestKind) => ledger.attempt("gateway", key, kind),
      complete: (seq, outcome, reads, writes) =>
        ledger.complete("gateway", key, seq, outcome, reads, writes),
      finish: () => {},
      snapshot: () => ledger.snapshot(),
    };
    const transport: typeof fetch = async (input, init) => {
      expect(init?.redirect).toBe("manual");
      const path = new URL(String(input)).pathname;
      if (path === "/start")
        return new Response(null, {
          status: 302,
          headers: { Location: "/next" },
        });
      if (path === "/broken") throw Error("network");
      return new Response("ok");
    };
    const gateway = await createIsolationGateway(
      run,
      origin,
      "Basic synthetic",
      transport,
    );
    try {
      expect(await (await fetch(gateway.origin + "/start")).text()).toBe("ok");
      expect((await fetch(gateway.origin + "/broken")).status).toBe(503);
      expect(
        (
          await fetch(gateway.origin + "/sw.js", {
            headers: { "sec-fetch-dest": "serviceworker" },
          })
        ).status,
      ).toBe(200);
      expect((await fetch(gateway.origin + "/image.png")).status).toBe(200);
      expect((await fetch(gateway.origin + "/excess")).status).toBe(503);
      expect(ledger.snapshot().state.observed).toBe(5);
      expect(ledger.snapshot().attempts.map((x) => x.outcome)).toContain(
        "network-error",
      );
    } finally {
      await gateway.close();
      ledger.close();
    }
  });
});
