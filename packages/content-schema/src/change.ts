import { canonical, order } from "./canonical.ts";
import { identity, type Registry } from "./model.ts";
import { projectNavigation } from "./navigation.ts";
import {
  assertHistoryPreserved,
  ContentError,
  contentIssue,
  indexRecords,
} from "./validation.ts";

export function registryDiff(previous: Registry, next: Registry) {
  const before = indexRecords(previous.records).exact;
  const after = indexRecords(next.records).exact;
  const change = [...new Set([...before.keys(), ...after.keys()])]
    .sort(order)
    .flatMap((entry) => {
      const oldRecord = before.get(entry);
      const record = after.get(entry);
      const status = !oldRecord
        ? "added"
        : !record
          ? "removed"
          : canonical(oldRecord) !== canonical(record)
            ? "changed"
            : undefined;
      return status ? [{ key: identity((record ?? oldRecord)!), status }] : [];
    });
  const controls = (
    [
      "locales",
      "countries",
      "subdivisions",
      "reviews",
      "approvals",
      "sources",
      "rights",
      "licenses",
      "tombstones",
      "replacements",
      "aliases",
      "migrations",
    ] as const
  ).filter((field) => canonical(previous[field]) !== canonical(next[field]));
  return { change, controls };
}

export function verifyRegistration(previous: Registry, next: Registry) {
  assertHistoryPreserved(previous, next);
  const oldRoutes = projectNavigation(previous).catalog;
  const current = projectNavigation(next);
  const paths = new Map(
    [
      ...current.catalog.subjects,
      ...current.catalog.topics,
      ...current.catalog.courses,
    ].map(({ id, href }) => [id, href]),
  );
  const aliases = new Map(
    current.aliases.map(({ from, href }) => [from, href]),
  );
  for (const old of [
    ...oldRoutes.subjects,
    ...oldRoutes.topics,
    ...oldRoutes.courses,
  ]) {
    const href = paths.get(old.id);
    if (
      href &&
      href !== old.href &&
      aliases.get(decodeURIComponent(old.href)) !== href
    ) {
      throw new ContentError([
        contentIssue(
          "MISSING_URL_ALIAS",
          "aliases",
          "Register the previous public URL before renaming the slug",
          old,
        ),
      ]);
    }
  }
  return registryDiff(previous, next);
}
