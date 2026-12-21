import { describe, expect, it } from "vitest";
import {
  configuredOperation,
  operatingDecision,
  paidCost,
  recommendPaid,
  type Usage,
} from "../../infrastructure/operations.ts";
import {
  estimateDev27,
  estimateDev29,
  maximumDev27Dau,
} from "../../tools/usage-model.ts";

const now = Date.parse("2026-12-21T03:00:00Z");
const usage = (overrides: Partial<Usage> = {}): Usage => ({
  requests: 0,
  cpuMs: 0,
  reads: 0,
  writes: 0,
  storageMB: 0,
  maxDatabaseMB: 0,
  databases: 1,
  staticFiles: 342,
  largestFileBytes: 1200,
  ...overrides,
});
const period = (daily: Usage, monthly = daily) => ({
  daily,
  monthly,
  observedAt: now,
  utcDay: "2026-12-21",
  utcMonth: "2026-12",
});
const paidBudget = {
  requests: 100_000_000,
  cpuMs: 300_000_000,
  reads: 100_000_000_000,
  writes: 500_000_000,
  storageMB: 50_000,
  monthlyUsd: 100,
};

describe("operating profiles and estimated charges", () => {
  it.each([
    [0, "normal", true],
    [70000, "alert", true],
    [80000, "slow", false],
    [95000, "read-only", false],
    [101000, "read-only", false],
  ] as const)("Free request threshold %s", (requests, state, upload) => {
    expect(
      operatingDecision(
        {
          profile: "Free",
          subscription: "Free",
          usage: period(usage({ requests })),
        },
        now,
      ),
    ).toMatchObject({ state, upload });
  });
  it("calculates separate Paid base and overage rates", () => {
    expect(
      paidCost(
        usage({
          requests: 11_000_000,
          cpuMs: 31_000_000,
          reads: 25_001_000_000,
          writes: 51_000_000,
          storageMB: 6000,
        }),
        6,
      ),
    ).toMatchObject({
      base: 5,
      requests: 0.3,
      cpu: 0.02,
      reads: 0.001,
      writes: 1,
      storage: 0.75,
    });
    expect(paidCost(usage()).total).toBe(5);
  });
  it("distinguishes Paid inclusion alert, overage, project cost cap and burst", () => {
    const run = (monthly: Usage, spike = false, budget = paidBudget) =>
      operatingDecision(
        {
          profile: "Paid",
          subscription: "Paid",
          budget,
          usage: { ...period(usage(), monthly), spike },
        },
        now,
      );
    expect(run(usage()).state).toBe("normal");
    expect(run(usage({ requests: 7_000_000 })).state).toBe("alert");
    expect(
      run(usage({ requests: 11_000_000 })).estimatedMonthlyUsd,
    ).toBeCloseTo(5.3);
    expect(run(usage({ writes: 145_000_000 })).state).toBe("read-only");
    expect(run(usage(), true).state).toBe("slow");
    expect(run(usage(), false, { ...paidBudget, monthlyUsd: 5.5 }).state).toBe(
      "slow",
    );
  });
  it("fails safely for unknown, inconsistent, stale, malformed and downgraded subscription data", () => {
    const sample = period(usage());
    expect(
      operatingDecision(
        {
          profile: "Paid",
          subscription: "Free",
          budget: paidBudget,
          usage: sample,
        },
        now,
      ).state,
    ).toBe("unverified");
    expect(
      operatingDecision(
        { profile: "Free", subscription: "Paid", usage: sample },
        now,
      ).upload,
    ).toBe(false);
    expect(
      operatingDecision(
        { profile: "Free", subscription: "Free", usage: sample },
        now,
      ).upload,
    ).toBe(true);
    expect(
      operatingDecision(
        { profile: "Free", subscription: "Free", usage: sample },
        now + 16 * 60000,
      ).state,
    ).toBe("unverified");
    expect(
      configuredOperation(
        { PE_OPERATING_PROFILE: "Paid", PE_OPERATION_USAGE: "invalid" },
        now,
      ).state,
    ).toBe("unverified");
    expect(configuredOperation({}, now).upload).toBe(false);
  });
  it("recommends based on distinct measured pressure days, requiring approval", () => {
    const sample = period(usage({ requests: 80001 }));
    const samples = [0, 1, 2].map((n) => ({
      ...sample,
      observedAt: now - n * 86400000,
      utcDay: new Date(now - n * 86400000).toISOString().slice(0, 10),
    }));
    expect(
      recommendPaid([sample, sample, sample], usage(), now).recommended,
    ).toBe(false);
    expect(recommendPaid(samples, usage(), now)).toMatchObject({
      recommended: true,
      pressuredDays: 3,
      requiresUserApproval: true,
    });
  });
  it("keeps ad assumptions separate and accounts for retained storage and Free boundaries", () => {
    const estimate = estimateDev27(1000000, true);
    expect(estimate.storageEndMB).toBeGreaterThan(estimate.storageStartMB);
    expect(estimate.paidCost.total).toBeGreaterThan(5);
    expect(estimate.ads[0]?.grossUsd).toBe(0);
    expect(estimate.ads[3]?.grossUsd).toBeGreaterThan(
      estimate.ads[1]?.grossUsd ?? 0,
    );
    expect(estimate.paidSingleDatabaseFits).toBe(false);
    const boundary = maximumDev27Dau();
    expect(boundary.atMaximum.freeExceeded).toEqual([]);
    expect(boundary.next.freeExceeded.length).toBeGreaterThan(0);
  });
  it("adds only modeled account security costs to the existing lifecycle estimates", () => {
    const baseline = estimateDev27(1000);
    const estimate = estimateDev29(1000);
    const conservative = estimateDev29(1000, true);
    expect(estimate.daily.requests).toBe(
      baseline.daily.requests + estimate.extraRequests,
    );
    expect(estimate.daily.storageMB).toBeGreaterThan(baseline.daily.storageMB);
    expect(conservative.daily.reads).toBeGreaterThan(estimate.daily.reads);
    expect(estimateDev29(1000000).freeExceeded.length).toBeGreaterThan(0);
  });
});
