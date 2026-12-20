import { closeSync, existsSync, openSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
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

export type ProviderObservation = {
  at: number;
  requests: number;
  reads: number;
  writes: number;
};

// Explicitly authorized direct browser sessions have no per-request client
// admission. The final provider delta must stay within the reserved amount;
// regressions and unobserved measurements cannot be treated as success.
export function manualObservationFits(
  before: ProviderObservation,
  after: ProviderObservation,
  planned: { clients: number; reads: number; writes: number },
) {
  const quantities = [
    before.at,
    before.requests,
    before.reads,
    before.writes,
    after.at,
    after.requests,
    after.reads,
    after.writes,
    planned.clients,
    planned.reads,
    planned.writes,
  ];
  if (
    !quantities.every((value) => Number.isSafeInteger(value) && value >= 0) ||
    planned.clients < 1 ||
    after.at < before.at
  )
    return false;
  const requests = after.requests - before.requests;
  const reads = after.reads - before.reads;
  const writes = after.writes - before.writes;
  return (
    requests >= 0 &&
    reads >= 0 &&
    writes >= 0 &&
    requests <= planned.clients * 3 &&
    reads <= planned.reads &&
    writes <= planned.writes
  );
}
type LedgerState = IsolationBudget & {
  accountId: string;
  origin: string;
  profile: "Free" | "Paid";
  d1: D1Budget;
  lastClock: number;
  provider: ProviderObservation | null;
  observed: number;
  observedReads: number;
  observedWrites: number;
};
type Stage = {
  id: string;
  limit: number;
  observed: number;
  reads: number;
  writes: number;
  readLimit: number;
  writeLimit: number;
  status: string;
  expires: number;
  ownerHash: string;
};
export type RequestKind =
  | "navigation"
  | "subresource"
  | "service-worker"
  | "redirect"
  | "retry"
  | "authentication"
  | "api"
  | "asset"
  | "poll";
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const checksum = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function validProvider(value: ProviderObservation, now: number) {
  return (
    [value.at, value.requests, value.reads, value.writes, now].every(integer) &&
    value.at <= now &&
    now - value.at <= 5 * 60_000
  );
}

export function initializeIsolationLedger(
  file: string,
  approval: {
    accountId: string;
    origin: string;
    profile: "Free" | "Paid";
    approvedLimit: number;
    approvedReads: number;
    approvedWrites: number;
  },
  now = Date.now(),
) {
  verifyIsolationTarget(approval, approval.origin);
  if (
    ![
      approval.approvedLimit,
      approval.approvedReads,
      approval.approvedWrites,
      now,
    ].every(integer) ||
    approval.approvedLimit < 1 ||
    !["Free", "Paid"].includes(approval.profile)
  )
    throw Error("Invalid approval");
  const address = new URL(approval.origin);
  if (address.origin !== approval.origin || address.protocol !== "https:")
    throw Error("Invalid isolated origin");
  closeSync(openSync(file, "wx")); // never overwrite a previous or incomplete run
  const db = new DatabaseSync(file);
  try {
    db.exec(
      "PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE ledger (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL, hash TEXT NOT NULL) STRICT; CREATE TABLE stages (id TEXT PRIMARY KEY, limit_count INTEGER NOT NULL, observed INTEGER NOT NULL, reads INTEGER NOT NULL, writes INTEGER NOT NULL, read_limit INTEGER NOT NULL, write_limit INTEGER NOT NULL, status TEXT NOT NULL, expires INTEGER NOT NULL, owner_hash TEXT NOT NULL) STRICT; CREATE TABLE attempts (stage TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, outcome TEXT NOT NULL, PRIMARY KEY(stage,seq)) STRICT;",
    );
    const state: LedgerState = {
      accountId: approval.accountId,
      origin: approval.origin,
      profile: approval.profile,
      approvedLimit: approval.approvedLimit,
      reserved: 0,
      blocked: false,
      d1: {
        approvedReads: approval.approvedReads,
        approvedWrites: approval.approvedWrites,
        reservedReads: 0,
        reservedWrites: 0,
      },
      lastClock: now,
      provider: null,
      observed: 0,
      observedReads: 0,
      observedWrites: 0,
    };
    const data = JSON.stringify(state);
    db.prepare("INSERT INTO ledger VALUES(1,?,?)").run(data, checksum(data));
  } finally {
    db.close();
  }
}

export class IsolationLedger {
  private readonly db: DatabaseSync;
  private readonly origin: string;
  constructor(file: string, origin: string) {
    this.origin = origin;
    if (!existsSync(file))
      throw Error("Isolation ledger must be initialized explicitly");
    this.db = new DatabaseSync(file, { open: true });
    try {
      this.db.exec("PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL");
      if (this.db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
        throw Error("Isolation ledger integrity failed");
      this.state();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
  private state(): LedgerState {
    const row = this.db
      .prepare("SELECT data,hash FROM ledger WHERE id=1")
      .get();
    if (!row || typeof row.data !== "string" || checksum(row.data) !== row.hash)
      throw Error("Isolation ledger integrity failed");
    const value = JSON.parse(row.data) as LedgerState;
    verifyIsolationTarget(value, this.origin);
    if (
      !["Free", "Paid"].includes(value.profile) ||
      typeof value.blocked !== "boolean" ||
      ![
        value.approvedLimit,
        value.reserved,
        value.lastClock,
        value.observed,
        value.observedReads,
        value.observedWrites,
        value.d1.approvedReads,
        value.d1.approvedWrites,
        value.d1.reservedReads,
        value.d1.reservedWrites,
      ].every(integer) ||
      value.approvedLimit < 1
    )
      throw Error("Isolation ledger invalid");
    return value;
  }
  private save(state: LedgerState) {
    const data = JSON.stringify(state);
    this.db
      .prepare("UPDATE ledger SET data=?,hash=? WHERE id=1")
      .run(data, checksum(data));
  }
  private transaction<T>(operation: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private stage(id: string, key: string): Stage {
    const result = this.db
      .prepare(
        "SELECT id,limit_count AS 'limit',observed,reads,writes,read_limit AS readLimit,write_limit AS writeLimit,status,expires,owner_hash AS ownerHash FROM stages WHERE id=?",
      )
      .get(id);
    if (!result || result.ownerHash !== checksum(key))
      throw Error("Unknown reservation or owner");
    return result as unknown as Stage;
  }
  private observe(
    state: LedgerState,
    sample: ProviderObservation,
    now: number,
  ) {
    if (
      !validProvider(sample, now) ||
      now < state.lastClock ||
      (state.provider && sample.at < state.provider.at)
    )
      throw Error(
        "Provider observation missing, stale or clock moved backwards",
      );
    const previous = state.provider;
    state.provider = {
      at: sample.at,
      requests: Math.max(sample.requests, previous?.requests ?? 0),
      reads: Math.max(sample.reads, previous?.reads ?? 0),
      writes: Math.max(sample.writes, previous?.writes ?? 0),
    };
    state.lastClock = now;
    if (
      state.provider.requests >= Math.floor(state.approvedLimit * 0.8) ||
      state.provider.reads >= Math.floor(state.d1.approvedReads * 0.8) ||
      state.provider.writes >= Math.floor(state.d1.approvedWrites * 0.8)
    )
      state.blocked = true;
  }
  recordProvider(sample: ProviderObservation, now = Date.now()) {
    return this.transaction(() => {
      const state = this.state();
      this.observe(state, sample, now);
      this.save(state);
      return state;
    });
  }
  reserve(
    id: string,
    limit: number,
    d1: { reads: number; writes: number },
    sample: ProviderObservation,
    now = Date.now(),
  ) {
    // Commit the high-water observation even if admission subsequently fails.
    this.recordProvider(sample, now);
    return this.transaction(() => {
      const state = this.state();
      if (state.blocked || !/^[-a-z0-9]{1,70}$/u.test(id))
        throw Error("Isolation blocked or invalid stage");
      this.observe(state, sample, now);
      if (state.blocked) throw Error("Provider headroom exhausted");
      if (
        sample.requests < state.observed ||
        sample.reads < state.observedReads ||
        sample.writes < state.observedWrites
      )
        throw Error("Provider has not caught up with observed requests");
      const next = reserveIsolationRequests(
        state,
        limit,
        state.provider!.requests,
        sample.at,
        now,
      );
      const nextD1 = reserveIsolationD1(state.d1, d1, {
        reads: state.provider!.reads,
        writes: state.provider!.writes,
      });
      const key = randomBytes(32).toString("hex");
      this.db
        .prepare("INSERT INTO stages VALUES(?,?,0,0,0,?,?, 'active',?,?)")
        .run(
          id,
          limit,
          d1.reads,
          d1.writes,
          Math.min(now + 5 * 60_000, sample.at + 5 * 60_000),
          checksum(key),
        );
      this.save({ ...state, ...next, d1: nextD1, lastClock: now });
      return { limit, key };
    });
  }
  attempt(id: string, key: string, kind: RequestKind, now = Date.now()) {
    return this.transaction(() => {
      const state = this.state(),
        stage = this.stage(id, key);
      if (
        state.blocked ||
        stage.status !== "active" ||
        now < state.lastClock ||
        now > stage.expires ||
        stage.observed >= stage.limit
      )
        throw Error("Isolation request admission stopped");
      const seq = stage.observed + 1;
      this.db.prepare("UPDATE stages SET observed=? WHERE id=?").run(seq, id);
      this.db
        .prepare("INSERT INTO attempts VALUES(?,?,?,'pending')")
        .run(id, seq, kind);
      this.save({ ...state, observed: state.observed + 1, lastClock: now });
      return seq;
    });
  }
  complete(
    id: string,
    key: string,
    seq: number,
    outcome: string,
    reads = 0,
    writes = 0,
    now = Date.now(),
  ) {
    return this.transaction(() => {
      const state = this.state(),
        stage = this.stage(id, key);
      if (
        !integer(reads) ||
        !integer(writes) ||
        !/^([1-5][0-9]{2}|network-error|cancelled)$/u.test(outcome)
      )
        throw Error("Invalid observation");
      const row = this.db
        .prepare(
          "UPDATE attempts SET outcome=? WHERE stage=? AND seq=? AND outcome='pending'",
        )
        .run(outcome, id, seq);
      if (row.changes !== 1) throw Error("Attempt already recorded");
      const nextReads = stage.reads + reads,
        nextWrites = stage.writes + writes;
      this.db
        .prepare("UPDATE stages SET reads=?,writes=? WHERE id=?")
        .run(nextReads, nextWrites, id);
      const blocked =
        state.blocked ||
        now < state.lastClock ||
        nextReads > stage.readLimit ||
        nextWrites > stage.writeLimit;
      this.save({
        ...state,
        blocked,
        lastClock: Math.max(now, state.lastClock),
        observedReads: state.observedReads + reads,
        observedWrites: state.observedWrites + writes,
      });
      return !blocked;
    });
  }
  finish(id: string, key: string, outcome: "passed" | "failed") {
    this.transaction(() => {
      if (this.stage(id, key).status !== "active")
        throw Error("Stage already finished");
      this.db.prepare("UPDATE stages SET status=? WHERE id=?").run(outcome, id);
    });
  }
  stop() {
    this.transaction(() => {
      const state = this.state();
      this.save({ ...state, blocked: true });
    });
  }
  snapshot() {
    return {
      state: this.state(),
      stages: this.db
        .prepare(
          "SELECT id,limit_count,observed,reads,writes,read_limit,write_limit,status,expires FROM stages ORDER BY rowid",
        )
        .all(),
      attempts: this.db
        .prepare(
          "SELECT kind,outcome,count(*) AS count FROM attempts GROUP BY kind,outcome",
        )
        .all(),
    };
  }
}

export function providerFromEnvironment(): ProviderObservation {
  const values = [
    process.env.PE_ISOLATION_PROVIDER_OBSERVED_AT,
    process.env.PE_ISOLATION_PROVIDER_REQUESTS,
    process.env.PE_ISOLATION_PROVIDER_D1_READS,
    process.env.PE_ISOLATION_PROVIDER_D1_WRITES,
  ];
  if (values.some((value) => !value))
    throw Error("A current provider measurement is required");
  return {
    at: Date.parse(values[0]!),
    requests: Number(values[1]),
    reads: Number(values[2]),
    writes: Number(values[3]),
  };
}

export function reserveRemoteRun(
  file: string,
  origin: string,
  limit: number,
  plannedD1 = { reads: limit * 8, writes: limit * 4 },
) {
  const ledger = new IsolationLedger(file, origin);
  const id = process.env.PE_ISOLATION_STAGE ?? "";
  let key: string;
  try {
    key = ledger.reserve(id, limit, plannedD1, providerFromEnvironment()).key;
  } catch (error) {
    ledger.close();
    throw error;
  }
  return {
    limit,
    attempt: (kind: RequestKind) => ledger.attempt(id, key, kind),
    complete: (seq: number, outcome: string, reads = 0, writes = 0) =>
      ledger.complete(id, key, seq, outcome, reads, writes),
    finish: (success: boolean) => {
      try {
        ledger.finish(id, key, success ? "passed" : "failed");
      } finally {
        ledger.close();
      }
    },
    snapshot: () => ledger.snapshot(),
  };
}
