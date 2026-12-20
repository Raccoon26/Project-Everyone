import { expect, it } from "vitest";
import {
  assessStaticBudget,
  estimateUsage,
  estimateFreeCapacity,
  estimateBetaCapacity,
  maximumModeledDau,
  estimateProductionCapacity,
  productionAssumptions,
} from "../../tools/usage-model.ts";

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
