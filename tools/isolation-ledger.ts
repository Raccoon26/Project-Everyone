import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import {
  initializeIsolationLedger,
  IsolationLedger,
  providerFromEnvironment,
} from "./isolation-budget.ts";
import { isolatedPlan } from "./prepare-isolated-validation.ts";

const root = resolve(import.meta.dirname, "../.git/dev27-runtime");
const file = join(root, "remote-budget.sqlite");
const origin = process.env.PE_ISOLATED_ORIGIN ?? "";
const address = new URL(origin);
assert(
  address.origin === origin &&
    address.protocol === "https:" &&
    address.hostname.startsWith(isolatedPlan.worker + ".") &&
    /^[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(address.hostname),
);
const command = process.argv[2];
if (command === "init") {
  // Initialization is deliberately explicit and exclusive after user approval.
  initializeIsolationLedger(file, {
    accountId: isolatedPlan.accountId,
    origin,
    profile: "Free",
    approvedLimit: isolatedPlan.requestBudget,
    approvedReads: isolatedPlan.readBudget,
    approvedWrites: isolatedPlan.writeBudget,
  });
} else {
  const ledger = new IsolationLedger(file, origin);
  try {
    if (command === "observe") ledger.recordProvider(providerFromEnvironment());
    else if (command === "stop") ledger.stop();
    else if (command !== "status") throw Error("Unknown ledger action");
    console.log(JSON.stringify(ledger.snapshot()));
  } finally {
    ledger.close();
  }
}
