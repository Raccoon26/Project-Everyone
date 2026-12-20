import { pathToFileURL } from "node:url";
import budget from "../infrastructure/free-budget.json" with { type: "json" };

const assumptions = {
  acceptedSyncsPerDau: 2,
  conflictRetryFraction: 0.1,
  authRequestsPerDau: 0.2,
  readsPerSyncAttempt: 32,
  readsPerAuth: 8,
  changesPerSync: 2,
  writesPerChange: 4,
  writesPerAuth: 2,
  managementRequests: 200,
  managementReads: 1_000,
  managementWrites: 120,
  registeredAccountsPerDau: 4,
  bytesPerRegisteredAccount: 12_000,
  commonStorageBytes: 5_000_000,
};

export function estimateUsage(dau: number) {
  if (!Number.isSafeInteger(dau) || dau < 0)
    throw new RangeError("DAU must be a non-negative safe integer");
  const syncs = dau * assumptions.acceptedSyncsPerDau;
  const retryAttempts = Math.ceil(syncs * assumptions.conflictRetryFraction);
  const auth = Math.ceil(dau * assumptions.authRequestsPerDau);
  return {
    dau,
    workerRequests:
      syncs + retryAttempts + auth + assumptions.managementRequests,
    d1RowsRead:
      (syncs + retryAttempts) * assumptions.readsPerSyncAttempt +
      auth * assumptions.readsPerAuth +
      assumptions.managementReads,
    d1RowsWritten:
      syncs * assumptions.changesPerSync * assumptions.writesPerChange +
      auth * assumptions.writesPerAuth +
      assumptions.managementWrites,
    storageMB:
      (dau *
        assumptions.registeredAccountsPerDau *
        assumptions.bytesPerRegisteredAccount +
        assumptions.commonStorageBytes) /
      1_000_000,
  };
}

// Public Free limits checked for DEV-23. This is a planning calculation,
// not a measurement of the production account or D1 billing metadata.
const freeLimits = {
  workerRequests: budget.workers.requestsPerDay,
  d1RowsRead: budget.d1.readRowsPerDay,
  d1RowsWritten: budget.d1.writtenRowsPerDay,
  storageMB: budget.d1.singleDatabaseMB,
};
const dev23Assumptions = {
  localeBootstrapPerDau: 0.1,
  pagesPerDau: 4,
  staticRequestsPerPage: 16,
  cacheHitFraction: 0.8,
  conservativeD1Multiplier: 2,
  miniflareWritesPerNewRecord: 5,
};

export function estimateFreeCapacity(dau: number, conservative = false) {
  const result = estimateUsage(dau);
  const factor = conservative ? dev23Assumptions.conservativeD1Multiplier : 1;
  const counted = {
    workerRequests:
      result.workerRequests +
      Math.ceil(dau * dev23Assumptions.localeBootstrapPerDau),
    d1RowsRead: result.d1RowsRead * factor,
    d1RowsWritten:
      (result.d1RowsWritten +
        dau *
          assumptions.acceptedSyncsPerDau *
          assumptions.changesPerSync *
          Math.max(
            0,
            dev23Assumptions.miniflareWritesPerNewRecord -
              assumptions.writesPerChange,
          )) *
      factor,
    storageMB: result.storageMB,
  };
  const staticRequests =
    dau * dev23Assumptions.pagesPerDau * dev23Assumptions.staticRequestsPerPage;
  const exceeded = (
    Object.keys(freeLimits) as (keyof typeof freeLimits)[]
  ).filter((key) => counted[key] > freeLimits[key]);
  return {
    dau,
    ...counted,
    staticRequests,
    staticCacheMisses: Math.round(
      staticRequests * (1 - dev23Assumptions.cacheHitFraction),
    ),
    exceeded,
  };
}

export function maximumModeledDau(conservative = false) {
  let low = 0,
    high = 1_000_000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (estimateFreeCapacity(middle, conservative).exceeded.length)
      high = middle;
    else low = middle;
  }
  return {
    maximumDau: low,
    atMaximum: estimateFreeCapacity(low, conservative),
    next: estimateFreeCapacity(high, conservative),
  };
}

export function estimateBetaCapacity(
  dau: number,
  additionalStaticRequestsPerPage = 0,
  conservative = false,
) {
  if (
    !Number.isSafeInteger(additionalStaticRequestsPerPage) ||
    additionalStaticRequestsPerPage < 0
  )
    throw new RangeError(
      "Additional static requests must be a non-negative integer",
    );
  const base = estimateFreeCapacity(dau, conservative);
  const staticRequests =
    base.staticRequests +
    dau * dev23Assumptions.pagesPerDau * additionalStaticRequestsPerPage;
  return {
    ...base,
    staticRequests,
    staticCacheMisses: Math.round(
      staticRequests * (1 - dev23Assumptions.cacheHitFraction),
    ),
    diagnosticWorkerRequests: 0,
    diagnosticD1Rows: 0,
    additionalStaticRequestsPerPage,
  };
}

export function assessStaticBudget(files: number, largestFileBytes: number) {
  if (
    !Number.isSafeInteger(files) ||
    files < 0 ||
    !Number.isSafeInteger(largestFileBytes) ||
    largestFileBytes < 0
  )
    throw new RangeError(
      "Static asset counts and bytes must be non-negative integers",
    );
  return {
    files,
    largestFileBytes,
    headroomFiles: budget.staticAssets.filesPerDeployment - files,
    fits:
      files <= budget.staticAssets.filesPerDeployment &&
      largestFileBytes <= budget.staticAssets.fileBytes,
    budgetCheckedOn: budget.checkedOn,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes("--dev24")) {
    const extra = Number(
      process.argv
        .find((arg) => arg.startsWith("--packed-extra="))
        ?.split("=")[1] ?? 0,
    );
    const sizes = [100, 1000, 10000, 100000, 1000000];
    console.log(
      JSON.stringify(
        {
          scope:
            "local beta diagnostic export only; account and D1 assumptions retained; additional static requests are an explicit model input",
          limits: freeLimits,
          baseline: sizes.map((dau) => estimateBetaCapacity(dau, extra)),
          conservative: sizes.map((dau) =>
            estimateBetaCapacity(dau, extra, true),
          ),
          baseMaximum: maximumModeledDau(),
          conservativeMaximum: maximumModeledDau(true),
        },
        null,
        2,
      ),
    );
  } else if (process.argv.includes("--dev23")) {
    const sizes = [100, 1000, 10000, 100000, 1000000];
    console.log(
      JSON.stringify(
        {
          limits: freeLimits,
          assumptions,
          additionalAssumptions: dev23Assumptions,
          base: sizes.map((dau) => estimateFreeCapacity(dau)),
          conservative: sizes.map((dau) => estimateFreeCapacity(dau, true)),
          baseMaximum: maximumModeledDau(),
          conservativeMaximum: maximumModeledDau(true),
        },
        null,
        2,
      ),
    );
  } else console.table([100, 1_000, 5_000, 10_000, 20_000].map(estimateUsage));
}
