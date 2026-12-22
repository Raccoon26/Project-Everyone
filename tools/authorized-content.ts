import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import {
  checkedFile,
  inspectActiveSnapshot,
} from "../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../packages/content-schema/src/validation.ts";
import { canonical, sha256 } from "../packages/content-schema/src/canonical.ts";
import {
  identity,
  type Registry,
} from "../packages/content-schema/src/model.ts";
import {
  publication,
  type PublicationAuthority,
  type PublicRecord,
} from "../packages/content-schema/src/publication.ts";
import { publicEligibility } from "../infrastructure/editorial/workspace.ts";

export async function readEditorialRegistry(
  database: string,
): Promise<Registry> {
  const path = resolve(database);
  // Verify path identity without reading the entire SQLite database into memory.
  const { lstat, realpath } = await import("node:fs/promises");
  const file = await lstat(path);
  if (
    !file.isFile() ||
    file.isSymbolicLink() ||
    file.nlink !== 1 ||
    (await realpath(path)) !== path
  )
    throw new Error("Expected the private editorial database");
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw new Error("Editorial database integrity failure");
    db.exec("BEGIN");
    return validateRegistry({
      ...JSON.parse(
        String(
          db.prepare("SELECT body FROM controls WHERE slot=1").get()?.body,
        ),
      ),
      records: db
        .prepare("SELECT body FROM records ORDER BY id,revision")
        .all()
        .map(({ body }) => JSON.parse(String(body))),
    });
  } finally {
    db.close();
  }
}

/** Authority is an operator-managed roster of actual verified people, held outside public assets. */
export async function readPublicationAuthority(
  path: string,
  rehearsal = false,
): Promise<PublicationAuthority> {
  const raw: unknown = JSON.parse((await checkedFile(path)).toString("utf8"));
  if (!Array.isArray(raw) || raw.length === 0)
    throw new Error("Approved publication roles required");
  const actors = new Map<string, string>();
  for (const role of raw) {
    if (
      !role ||
      typeof role.actor !== "string" ||
      !role.actor ||
      (!rehearsal && role.actor.startsWith("test-")) ||
      !["reviewer", "expert", "publisher"].includes(role.role) ||
      actors.has(role.actor)
    )
      throw new Error(
        "Distinct, explicitly authorized reviewers and publishers required",
      );
    actors.set(role.actor, role.role);
  }
  return (actor, role) => actors.get(actor) === role;
}

/** Re-evaluate the active exact revisions against the current private registry.
 * A receipt or test snapshot alone cannot authorize a release. */
export async function authorizedContent(
  store: string,
  registry: Registry,
  asOf: string,
  authority: PublicationAuthority,
) {
  const records: PublicRecord[] = [];
  const snapshot = await inspectActiveSnapshot(store, "public", (_file, rows) =>
    records.push(...rows),
  );
  if (!snapshot || !records.length)
    throw new Error("No nonempty authorized public snapshot");
  const projection = publication(
    registry,
    {
      id: snapshot.manifest.releaseId,
      channel: "public",
      asOf,
      members: records.map(({ id, revision }) => ({ id, revision })),
    },
    authority,
  );
  const eligible = publicEligibility(registry);
  const expected = new Map(
    projection.records.map((row) => [identity(row), sha256(canonical(row))]),
  );
  if (
    expected.size !== records.length ||
    records.some(
      (row) =>
        !eligible(row) ||
        expected.get(identity(row)) !== sha256(canonical(row)),
    )
  )
    throw new Error("Active public snapshot is no longer eligible");
  const manifestHash = sha256(canonical(snapshot.manifest));
  const replacements = registry.replacements
    .filter(
      ({ from, to }) =>
        snapshot.withdrawals.some(
          (w) =>
            w.id === from.id &&
            (w.revision === undefined || w.revision === from.revision),
        ) && expected.has(identity(to)),
    )
    .map(({ from, to }) => ({ from, to }));
  return { snapshot, records, manifestHash, replacements };
}
