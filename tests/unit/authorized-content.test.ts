import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { authorizedContent } from "../../tools/authorized-content.ts";
import {
  activateRelease,
  stageRelease,
  recordWithdrawals,
} from "../../packages/content-schema/src/snapshot.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { concept, record, ref, reviewed } from "../fixtures/content-engine.ts";
import { openLearningCatalog } from "../../packages/learning-engine/src/catalog.ts";

it("revalidates a public snapshot against current independent authorization, rights and withdrawals", async () => {
  const store = await mkdtemp(join(tmpdir(), "authorized-content-review-"));
  const input = validateRegistry(
    reviewed([{ ...concept, origin: "authored" }]),
  );
  const authority = (actor: string, role: string) => actor === "test-" + role;
  const release = {
    id: "synthetic-authority-rehearsal",
    asOf: "2026-06-01",
    channel: "public" as const,
  };
  try {
    await stageRelease(store, input, release, { authorized: authority });
    await activateRelease(store, release.id, input, "public");
    const candidate = await authorizedContent(
      store,
      input,
      release.asOf,
      authority,
    );
    expect(candidate.records).toHaveLength(1);
    await expect(
      authorizedContent(store, input, release.asOf, () => false),
    ).rejects.toThrow();
    const withoutRights = structuredClone(input);
    withoutRights.rights[0]!.verified = false;
    await expect(
      authorizedContent(store, withoutRights, release.asOf, authority),
    ).rejects.toThrow();
    await recordWithdrawals(
      store,
      [{ id: concept.id, on: release.asOf, reason: "safety" }],
      "public",
    );
    await expect(
      authorizedContent(store, input, release.asOf, authority),
    ).rejects.toThrow();
  } finally {
    await rm(store, { recursive: true, force: true });
  }
});

it("publishes an approved actual-shaped course against a separate listed discipline", async () => {
  const store = await mkdtemp(join(tmpdir(), "listed-course-review-"));
  const subject = record(
    "discipline:01",
    "discipline",
    { intro: "Public catalogue" },
    {
      origin: "authored",
      purpose: "listing",
      slug: "mathematics",
      visibility: "listed",
    },
  );
  const course = record(
    "course:listed-subject",
    "course",
    {
      intro: "Course introduction",
      level: 1,
      objectives: [],
      prerequisites: [],
      outline: [],
      aliases: [],
    },
    {
      origin: "authored",
      disciplines: [subject.id],
      links: [ref("subject", subject)],
    },
  );
  const raw = reviewed([course]);
  raw.records.push(subject);
  const registry = validateRegistry(raw);
  const authority = (actor: string, role: string) => actor === "test-" + role;
  const release = {
    id: "listed-subject-rehearsal",
    asOf: "2026-06-01",
    channel: "public" as const,
  };
  try {
    await stageRelease(store, registry, release, { authorized: authority });
    await activateRelease(store, release.id, registry, "public");
    const approved = await authorizedContent(
      store,
      registry,
      release.asOf,
      authority,
    );
    expect(approved.records.map((row) => row.id)).toEqual([course.id]);
    const catalog = await openLearningCatalog(store, {
      channel: "public",
      authorize: () => true,
    });
    expect(catalog.courses[0]?.subject).toEqual({
      id: subject.id,
      revision: 1,
    });
    expect(course.links).toEqual([ref("subject", subject)]);
  } finally {
    await rm(store, { recursive: true, force: true });
  }
});
