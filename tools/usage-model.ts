import { pathToFileURL } from "node:url";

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

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  console.table([100, 1_000, 5_000, 10_000, 20_000].map(estimateUsage));
}
