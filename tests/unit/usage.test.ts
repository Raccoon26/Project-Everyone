import { expect, it } from "vitest";
import { estimateUsage } from "../../tools/usage-model.ts";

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
