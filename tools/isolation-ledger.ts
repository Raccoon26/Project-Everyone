import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import {
  initializeIsolationLedger,
  IsolationLedger,
  manualObservationFits,
  providerFromEnvironment,
} from "./isolation-budget.ts";
import {
  dev28Plan,
  dev29Plan,
  dev31Plan,
  dev32Plan,
  isolatedPlan,
} from "./prepare-isolated-validation.ts";

const dev28 = process.env.PE_ISOLATION_PLAN === "dev28";
const dev29 = process.env.PE_ISOLATION_PLAN === "dev29";
const dev31 = process.env.PE_ISOLATION_PLAN === "dev31";
const dev32 = process.env.PE_ISOLATION_PLAN === "dev32";
const plan = dev32
  ? dev32Plan
  : dev31
    ? dev31Plan
    : dev29
      ? dev29Plan
      : dev28
        ? dev28Plan
        : isolatedPlan;
const root = resolve(
  import.meta.dirname,
  dev32
    ? "../.git/dev32-runtime"
    : dev31
      ? "../.git/dev31-runtime"
      : dev29
        ? "../.git/dev29-runtime"
        : dev28
          ? "../.git/dev28-runtime"
          : "../.git/dev27-runtime",
);
const file = join(root, "remote-budget.sqlite");
const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const address = new URL(origin);
assert(
  address.origin === origin &&
    address.protocol === "https:" &&
    address.hostname.startsWith(plan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(address.hostname),
);
const command = process.argv[2];
if (command === "init") {
  // Initialization is deliberately explicit and exclusive after user approval.
  initializeIsolationLedger(file, {
    accountId: plan.accountId,
    origin,
    profile: "Free",
    approvedLimit: plan.requestBudget,
    approvedReads: plan.readBudget,
    approvedWrites: plan.writeBudget,
  });
} else {
  const ledger = new IsolationLedger(file, origin);
  try {
    if (command === "reserve-manual") {
      // Direct, explicitly approved browser verification is conservatively
      // reserved in the same ledger. Provider metrics are recorded separately;
      // this path does not claim individual client-side pre-admission.
      const stage = process.env.PE_ISOLATION_STAGE ?? "";
      assert(/^manual-[-a-z0-9]{1,62}$/u.test(stage));
      const limit = Number(process.env.PE_ISOLATED_CLIENT_LIMIT);
      const reads = Number(process.env.PE_ISOLATION_MANUAL_READS);
      const writes = Number(process.env.PE_ISOLATION_MANUAL_WRITES);
      const before = providerFromEnvironment();
      const { key } = ledger.reserve(stage, limit, { reads, writes }, before);
      try {
        writeFileSync(
          join(root, stage + ".json"),
          JSON.stringify({
            key,
            before,
            planned: { clients: limit, reads, writes },
          }),
          { flag: "wx", mode: 0o600 },
        );
      } catch (error) {
        ledger.stop();
        throw error;
      }
    } else if (command === "finish-manual") {
      try {
        const stage = process.env.PE_ISOLATION_STAGE ?? "";
        assert(/^manual-[-a-z0-9]{1,62}$/u.test(stage));
        const { key, before, planned } = JSON.parse(
          readFileSync(join(root, stage + ".json"), "utf8"),
        );
        const outcome = process.env.PE_ISOLATION_MANUAL_OUTCOME;
        assert(outcome === "passed" || outcome === "failed");
        const after = providerFromEnvironment();
        ledger.recordProvider(after);
        const fits = manualObservationFits(before, after, planned);
        ledger.finish(stage, key, fits ? outcome : "failed");
        if (!fits) throw Error("Manual provider delta outside reservation");
      } catch (error) {
        ledger.stop();
        throw error;
      }
    } else if (command === "observe")
      ledger.recordProvider(providerFromEnvironment());
    else if (command === "stop") ledger.stop();
    else if (command !== "status") throw Error("Unknown ledger action");
    console.log(JSON.stringify(ledger.snapshot()));
  } finally {
    ledger.close();
  }
}
