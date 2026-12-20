import { expect, it } from "vitest";
import {
  assessStaticBudget,
  estimateUsage,
  estimateFreeCapacity,
  estimateBetaCapacity,
  maximumModeledDau,
  estimateProductionCapacity,
  productionAssumptions,
  estimateLifecycleCapacity,
  freeProtection,
} from "../../tools/usage-model.ts";
import {
  reserveIsolationRequests,
  reserveIsolationD1,
  verifyIsolationTarget,
} from "../../tools/isolation-budget.ts";
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";

it("accounts for deletion and export traffic and isolates the Worker-first gate cost", () => {
  const prior = estimateProductionCapacity(1000);
  const result = estimateLifecycleCapacity(1000);
  expect(result.deletions).toBe(1);
  expect(result.exports).toBe(3);
  expect(result.workerRequests).toBe(prior.workerRequests + 6);
  expect(result.isolatedWorkerRequests).toBe(
    result.workerRequests + result.staticRequests,
  );
  expect(estimateLifecycleCapacity(1000, true).d1RowsWritten).toBe(
    result.d1RowsWritten * 2,
  );
});

it("uses fresh account-wide measurements at the 70/80/95 percent protection boundaries", () => {
  const now = 1_800_000_000_000;
  const usage = {
    workerRequests: 69999,
    d1RowsRead: 100,
    d1RowsWritten: 100,
    storageMB: 1,
  };
  expect(freeProtection(usage, now, now).state).toBe("normal");
  expect(
    freeProtection({ ...usage, workerRequests: 70000 }, now, now).state,
  ).toBe("alert");
  expect(
    freeProtection({ ...usage, d1RowsWritten: 80000 }, now, now).state,
  ).toBe("slow");
  expect(
    freeProtection({ ...usage, d1RowsWritten: 95000 }, now, now),
  ).toMatchObject({ state: "read-only", upload: false, retryAfter: 120 });
  expect(freeProtection(usage, now - 16 * 60000, now).state).toBe("unverified");
  expect(freeProtection({}, now, now).upload).toBe(false);
});

it("reserves across runs before requests and refuses overshoot, stale or blocked provider measurements", () => {
  const state = { approvedLimit: 2000, reserved: 0, blocked: false };
  const now = 1_800_000_000_000;
  const target = {
    accountId: projectCloudflareAccountId,
    origin: "https://project-everyone-dev26-validation.example.workers.dev",
  };
  expect(() => verifyIsolationTarget(target, target.origin)).not.toThrow();
  expect(() =>
    verifyIsolationTarget(
      target,
      "https://project-everyone-dev26-validation.other.workers.dev",
    ),
  ).toThrow();
  expect(() =>
    verifyIsolationTarget({ ...target, accountId: "wrong" }, target.origin),
  ).toThrow();
  const first = reserveIsolationRequests(state, 360, 0, now, now);
  expect(first.reserved).toBe(1080);
  expect(reserveIsolationRequests(first, 100, 500, now, now).reserved).toBe(
    1380,
  );
  expect(() => reserveIsolationRequests(first, 200, 500, now, now)).toThrow();
  expect(() => reserveIsolationRequests(first, 1, 2141, now, now)).toThrow();
  expect(() =>
    reserveIsolationRequests(first, 1, 500, now - 301000, now),
  ).toThrow();
  expect(() =>
    reserveIsolationRequests({ ...state, blocked: true }, 1, 0, now, now),
  ).toThrow();
  const d1 = {
    approvedReads: 50000,
    approvedWrites: 5000,
    reservedReads: 0,
    reservedWrites: 0,
  };
  const firstD1 = reserveIsolationD1(
    d1,
    { reads: 800, writes: 300 },
    { reads: 45, writes: 41 },
  );
  expect(firstD1).toMatchObject({ reservedReads: 845, reservedWrites: 341 });
  expect(() =>
    reserveIsolationD1(
      firstD1,
      { reads: 1, writes: 1 },
      { reads: 45, writes: 4000 },
    ),
  ).toThrow();
  expect(() =>
    reserveIsolationD1(
      firstD1,
      { reads: 1, writes: 1 },
      { reads: NaN, writes: 1 },
    ),
  ).toThrow();
});

it("separates guest, initial upload, delta sync and reserve thresholds", () => {
  const baseline = estimateProductionCapacity(1000);
  expect(baseline).toMatchObject({
    dau: 1000,
    guests: 750,
    loggedIn: 250,
    syncUsers: 200,
    firstSyncUsers: 10,
    initialRecords: 200,
    recordedChanges: 800,
    diagnosticRemoteRequests: 0,
    exceeded: [],
  });
  expect(estimateProductionCapacity(1000, true).d1RowsWritten).toBe(
    baseline.d1RowsWritten * 2,
  );
  const guest = estimateProductionCapacity(100000, false, {
    ...productionAssumptions,
    loginFraction: 0,
  });
  expect(guest.syncUsers).toBe(0);
  expect(guest.d1RowsWritten).toBe(120);
  expect(guest.staticRequests).toBe(10300000);
  expect(estimateProductionCapacity(100000, true).exceeded).toContain(
    "d1RowsWritten",
  );
  expect(() =>
    estimateProductionCapacity(1, false, {
      ...productionAssumptions,
      loginFraction: 1.5,
    }),
  ).toThrow(RangeError);
});

it("models local beta export with no Worker or D1 cost and isolates static request overhead", () => {
  const base = estimateFreeCapacity(1000);
  expect(estimateBetaCapacity(1000, 5)).toMatchObject({
    workerRequests: base.workerRequests,
    d1RowsWritten: base.d1RowsWritten,
    diagnosticWorkerRequests: 0,
    diagnosticD1Rows: 0,
    staticRequests: base.staticRequests + 20000,
  });
  expect(() => estimateBetaCapacity(1000, -1)).toThrow(RangeError);
});

it("includes conflict retries in requests and reads and keeps accepted writes idempotent", () => {
  expect(estimateUsage(1_000)).toEqual({
    dau: 1_000,
    workerRequests: 2_600,
    d1RowsRead: 73_000,
    d1RowsWritten: 16_520,
    storageMB: 53,
  });
});

it("retains management overhead at zero active accounts", () => {
  expect(estimateUsage(0)).toEqual({
    dau: 0,
    workerRequests: 200,
    d1RowsRead: 1_000,
    d1RowsWritten: 120,
    storageMB: 5,
  });
});

it.each([-1, 1.2, Infinity])("rejects invalid DAU %s", (dau) => {
  expect(() => estimateUsage(dau)).toThrow(RangeError);
});

it("includes local D1 write evidence and country lookup in the Free envelope without counting static assets as Worker calls", () => {
  expect(estimateFreeCapacity(1000)).toMatchObject({
    workerRequests: 2700,
    d1RowsWritten: 20520,
    staticRequests: 64000,
    staticCacheMisses: 12800,
    exceeded: [],
  });
  for (const conservative of [false, true]) {
    const boundary = maximumModeledDau(conservative);
    expect(boundary.atMaximum.exceeded).toEqual([]);
    expect(boundary.next.exceeded).toContain("d1RowsWritten");
    expect(boundary.next.dau).toBe(boundary.maximumDau + 1);
  }
  expect(maximumModeledDau(true).maximumDau).toBeLessThan(
    maximumModeledDau().maximumDau,
  );
});

it("rejects both file-count and individual-file excess in the recorded Free static deployment budget", () => {
  expect(assessStaticBudget(20000, 25 * 1024 * 1024)).toMatchObject({
    fits: true,
    headroomFiles: 0,
  });
  expect(assessStaticBudget(20001, 1).fits).toBe(false);
  expect(assessStaticBudget(1, 25 * 1024 * 1024 + 1).fits).toBe(false);
});
