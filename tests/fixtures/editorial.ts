import { record, reviewed } from "./content-engine.ts";

export function editorialSeed() {
  const source = record("concept:editorial-published", "concept", {
    summary: "Synthetic approved concept for local release review",
  });
  const draft = record(
    "concept:editorial-draft",
    "concept",
    { summary: "Synthetic learning content awaiting independent review" },
    { author: "editor-writer", title: "Editorial draft example" },
  );
  const seed = reviewed([source, draft]);
  seed.records[1] = draft;
  seed.reviews = seed.reviews.filter(({ target }) => target.id !== draft.id);
  seed.approvals = seed.approvals.filter(
    ({ target }) => target.id !== draft.id,
  );
  seed.rights.find(({ target }) => target.id === draft.id)!.verified = false;
  return seed;
}
