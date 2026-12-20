import { open, readFile, writeFile, unlink } from "node:fs/promises";
import { projectCloudflareAccountId } from "./cloudflare-account.ts";

export type IsolationBudget = {
  approvedLimit: number;
  reserved: number;
  blocked: boolean;
};

export function verifyIsolationTarget(
  state: { accountId?: string; origin?: string },
  origin: string,
) {
  if (state.accountId !== projectCloudflareAccountId || state.origin !== origin)
    throw new Error("Unverified isolated account or origin");
}

type D1Budget = {
  approvedReads: number;
  approvedWrites: number;
  reservedReads: number;
  reservedWrites: number;
};

export function reserveIsolationD1(
  d1: D1Budget,
  planned: { reads: number; writes: number },
  observed: { reads: number; writes: number },
) {
  if (
    !d1 ||
    ![
      d1.approvedReads,
      d1.approvedWrites,
      d1.reservedReads,
      d1.reservedWrites,
      observed.reads,
      observed.writes,
      planned.reads,
      planned.writes,
    ].every((value) => Number.isSafeInteger(value) && value >= 0)
  )
    throw new Error("Isolation D1 budget unavailable");
  const reservedReads =
    Math.max(d1.reservedReads, observed.reads) + planned.reads;
  const reservedWrites =
    Math.max(d1.reservedWrites, observed.writes) + planned.writes;
  if (
    reservedReads > Math.floor(d1.approvedReads * 0.8) ||
    reservedWrites > Math.floor(d1.approvedWrites * 0.8)
  )
    throw new Error("Isolation D1 budget would be exhausted");
  return { ...d1, reservedReads, reservedWrites };
}

export function reserveIsolationRequests(
  state: IsolationBudget,
  plannedClientRequests: number,
  providerRequests: number,
  observedAt: number,
  now: number,
) {
  if (
    state.blocked !== false ||
    ![
      state.approvedLimit,
      state.reserved,
      plannedClientRequests,
      providerRequests,
      observedAt,
      now,
    ].every(Number.isSafeInteger) ||
    state.approvedLimit < 1 ||
    state.reserved < 0 ||
    plannedClientRequests < 1 ||
    providerRequests < 0 ||
    observedAt > now ||
    now - observedAt > 5 * 60_000
  )
    throw new Error("Isolation request budget unavailable or stale");
  // A client fetch may include additional invocations/redirects and adaptive
  // analytics can lag. Reserve three per client request plus 20% headroom.
  const reserved =
    Math.max(state.reserved, providerRequests) + 3 * plannedClientRequests;
  if (reserved > Math.floor(state.approvedLimit * 0.8))
    throw new Error("Isolation request budget would be exhausted");
  return { ...state, reserved };
}

export async function reserveRemoteRun(
  ledger: string,
  origin: string,
  plannedClientRequests: number,
  plannedD1 = {
    reads: plannedClientRequests * 8,
    writes: plannedClientRequests * 4,
  },
) {
  const lockPath = ledger + ".lock";
  const lock = await open(lockPath, "wx");
  try {
    const state = JSON.parse(
      await readFile(ledger, "utf8"),
    ) as IsolationBudget & {
      d1: D1Budget;
      accountId: string;
      origin: string;
    };
    verifyIsolationTarget(state, origin);
    const count = process.env.PE_ISOLATION_PROVIDER_REQUESTS;
    const time = process.env.PE_ISOLATION_PROVIDER_OBSERVED_AT;
    const read = process.env.PE_ISOLATION_PROVIDER_D1_READS;
    const write = process.env.PE_ISOLATION_PROVIDER_D1_WRITES;
    if (!count || !time || !read || !write)
      throw new Error("A current provider measurement is required");
    const next = reserveIsolationRequests(
      state,
      plannedClientRequests,
      Number(count),
      Date.parse(time),
      Date.now(),
    );
    const d1 = reserveIsolationD1(state.d1, plannedD1, {
      reads: Number(read),
      writes: Number(write),
    });
    await writeFile(ledger, JSON.stringify({ ...next, d1 }));
    return plannedClientRequests;
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
