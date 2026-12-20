import free from "./free-budget.json" with { type: "json" };
import paid from "./paid-budget.json" with { type: "json" };

export type Profile = "Free" | "Paid";
export type Usage = {
  requests: number;
  cpuMs: number;
  reads: number;
  writes: number;
  storageMB: number;
  maxDatabaseMB: number;
  databases: number;
  staticFiles: number;
  largestFileBytes: number;
};
export type PeriodUsage = {
  daily: Usage;
  monthly: Usage;
  observedAt: number;
  utcDay?: string;
  utcMonth?: string;
  storageGBMonths?: number;
  spike?: boolean;
  cpuLimitErrors?: number;
  repeatedDeferral?: boolean;
};
export type ProjectBudget = {
  requests: number;
  reads: number;
  writes: number;
  storageMB: number;
  cpuMs: number;
  monthlyUsd?: number;
};
export type OperatingSettings = {
  profile?: string;
  subscription?: string;
  budget?: ProjectBudget;
  usage?: PeriodUsage;
};
const fields = [
  "requests",
  "cpuMs",
  "reads",
  "writes",
  "storageMB",
  "maxDatabaseMB",
  "databases",
  "staticFiles",
  "largestFileBytes",
] as const;
const nonnegative = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;
const ratio = (n: number, cap: number) =>
  cap === 0 ? (n === 0 ? 0 : Infinity) : n / cap;

export function paidCost(
  month: Usage,
  storageGBMonths = month.storageMB / 1000,
) {
  if (
    !fields.every((key) => nonnegative(month[key])) ||
    !nonnegative(storageGBMonths)
  )
    throw Error("Invalid billing estimate");
  const extra = (amount: number, included: number, rate: number) =>
    (Math.max(0, amount - included) / 1_000_000) * rate;
  const costs = {
    base: paid.workers.monthlyBaseUsd,
    requests: extra(
      month.requests,
      paid.workers.includedRequests,
      paid.workers.requestUsdPerMillion,
    ),
    cpu: extra(
      month.cpuMs,
      paid.workers.includedCpuMs,
      paid.workers.cpuUsdPerMillionMs,
    ),
    reads: extra(month.reads, paid.d1.includedReads, paid.d1.readUsdPerMillion),
    writes: extra(
      month.writes,
      paid.d1.includedWrites,
      paid.d1.writeUsdPerMillion,
    ),
    storage:
      Math.max(0, storageGBMonths - paid.d1.includedStorageGB) *
      paid.d1.storageUsdPerGBMonth,
    databases:
      Math.max(0, month.databases - paid.d1.includedDatabases) *
      paid.d1.additionalDatabaseUsdPerMonth,
  };
  return {
    ...costs,
    total: Object.values(costs).reduce((sum, value) => sum + value, 0),
  };
}

const freeBudget: ProjectBudget = {
  requests: free.workers.requestsPerDay,
  reads: free.d1.readRowsPerDay,
  writes: free.d1.writtenRowsPerDay,
  storageMB: free.d1.accountStorageMB,
  cpuMs: free.workers.requestsPerDay * free.workers.cpuMsPerInvocation,
};
export function operatingDecision(
  settings: OperatingSettings,
  now = Date.now(),
) {
  const profile = settings.profile ?? "Free",
    subscribed = settings.subscription ?? "unknown",
    usage = settings.usage;
  const fail = () => ({
    state: "unverified" as const,
    upload: false,
    retryAfter: 120,
    profile,
    subscription: subscribed,
    warning: true,
    estimatedMonthlyUsd: null,
  });
  if (
    !["Free", "Paid"].includes(profile) ||
    subscribed !== profile ||
    !usage ||
    !nonnegative(now) ||
    !nonnegative(usage.observedAt) ||
    usage.observedAt > now ||
    now - usage.observedAt > 15 * 60_000 ||
    !usage.daily ||
    !usage.monthly ||
    !fields.every(
      (key) => nonnegative(usage.daily[key]) && nonnegative(usage.monthly[key]),
    )
  )
    return fail();
  const date = new Date(now).toISOString();
  if (usage.utcDay !== date.slice(0, 10) || usage.utcMonth !== date.slice(0, 7))
    return fail();
  const limits = profile === "Free" ? free : paid;
  const budget =
    settings.budget ?? (profile === "Free" ? freeBudget : undefined);
  if (
    !budget ||
    ![
      budget.requests,
      budget.cpuMs,
      budget.reads,
      budget.writes,
      budget.storageMB,
    ].every((n) => nonnegative(n) && n > 0) ||
    (profile === "Paid" &&
      (!nonnegative(budget.monthlyUsd) ||
        budget.monthlyUsd < paid.workers.monthlyBaseUsd)) ||
    (usage.storageGBMonths !== undefined && !nonnegative(usage.storageGBMonths))
  )
    return fail();
  const metrics = profile === "Free" ? usage.daily : usage.monthly;
  const published = profile === "Free" ? freeBudget : undefined;
  const budgetPeak = Math.max(
    ...(["requests", "cpuMs", "reads", "writes", "storageMB"] as const).map(
      (key) =>
        ratio(
          metrics[key],
          Math.min(budget[key], published?.[key] ?? Infinity),
        ),
    ),
  );
  const maxDb = limits.d1.singleDatabaseMB,
    maxStorage = limits.d1.accountStorageMB,
    dbCount = profile === "Free" ? free.d1.databases : paid.d1.maxDatabases;
  const physicalPeak = Math.max(
    ratio(metrics.maxDatabaseMB, maxDb),
    ratio(metrics.storageMB, maxStorage),
    ratio(metrics.databases, dbCount),
    ratio(metrics.staticFiles, limits.staticAssets.filesPerDeployment),
    ratio(metrics.largestFileBytes, limits.staticAssets.fileBytes),
  );
  const estimate =
    profile === "Paid"
      ? paidCost(usage.monthly, usage.storageGBMonths).total
      : null;
  const includedPeak =
    profile === "Paid"
      ? Math.max(
          ratio(metrics.requests, paid.workers.includedRequests),
          ratio(metrics.cpuMs, paid.workers.includedCpuMs),
          ratio(metrics.reads, paid.d1.includedReads),
          ratio(metrics.writes, paid.d1.includedWrites),
          ratio(metrics.storageMB, paid.d1.includedStorageGB * 1000),
        )
      : 0;
  const peak = Math.max(
    budgetPeak,
    physicalPeak,
    estimate === null ? 0 : ratio(estimate, budget.monthlyUsd!),
  );
  const state =
    peak >= 0.95
      ? "read-only"
      : peak >= 0.8 || usage.spike === true
        ? "slow"
        : peak >= 0.7 || includedPeak >= 0.7
          ? "alert"
          : "normal";
  return {
    state,
    upload: state === "normal" || state === "alert",
    retryAfter: state === "read-only" ? 120 : state === "slow" ? 60 : 0,
    profile,
    subscription: subscribed,
    warning: state !== "normal",
    estimatedMonthlyUsd: estimate,
  };
}

export type OperatingEnvironment = {
  PE_OPERATING_PROFILE?: string;
  PE_ACTUAL_SUBSCRIPTION?: string;
  PE_OPERATION_BUDGET?: string;
  PE_OPERATION_USAGE?: string;
  SYNC_READ_ONLY?: string;
};
export function configuredOperation(
  env: OperatingEnvironment,
  now = Date.now(),
) {
  let settings: OperatingSettings = {
    profile: env.PE_OPERATING_PROFILE,
    subscription: env.PE_ACTUAL_SUBSCRIPTION,
  };
  try {
    settings = {
      ...settings,
      budget: env.PE_OPERATION_BUDGET
        ? JSON.parse(env.PE_OPERATION_BUDGET)
        : undefined,
      usage: env.PE_OPERATION_USAGE
        ? JSON.parse(env.PE_OPERATION_USAGE)
        : undefined,
    };
  } catch {
    return operatingDecision(settings, now);
  }
  return operatingDecision(settings, now);
}

export function recommendPaid(
  samples: PeriodUsage[],
  expectedMonth: Usage,
  now = Date.now(),
) {
  const weekStart = now - 7 * 86400000;
  const byDay = new Map<string, PeriodUsage>();
  for (const item of samples) {
    if (
      !nonnegative(item.observedAt) ||
      item.observedAt < weekStart ||
      item.observedAt > now ||
      !item.daily ||
      !fields.every((k) => nonnegative(item.daily[k]))
    )
      continue;
    const day = new Date(item.observedAt).toISOString().slice(0, 10);
    if (item.utcDay !== day) continue;
    const existing = byDay.get(day);
    if (!existing || existing.observedAt < item.observedAt)
      byDay.set(day, item);
  }
  const pressured = [...byDay.values()].filter(
    ({ daily, cpuLimitErrors, repeatedDeferral }) =>
      daily.requests >= free.workers.requestsPerDay * 0.8 ||
      daily.reads >= free.d1.readRowsPerDay * 0.8 ||
      daily.writes >= free.d1.writtenRowsPerDay * 0.8 ||
      daily.maxDatabaseMB >= free.d1.singleDatabaseMB * 0.8 ||
      daily.storageMB >= free.d1.accountStorageMB * 0.8 ||
      daily.databases >= free.d1.databases * 0.8 ||
      daily.staticFiles >= free.staticAssets.filesPerDeployment * 0.8 ||
      (cpuLimitErrors ?? 0) > 0 ||
      repeatedDeferral === true,
  );
  return {
    recommended: pressured.length >= 3,
    pressuredDays: pressured.length,
    observedDays: byDay.size,
    estimatedPaidUsd: paidCost(expectedMonth).total,
    requiresUserApproval: true,
  };
}
