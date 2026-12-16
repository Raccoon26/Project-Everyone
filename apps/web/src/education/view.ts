import { periodStatus } from "../../../../packages/content-schema/src/curriculum.ts";
import {
  compareEditions,
  editionKey,
  territory,
  type Edition,
  type Labelled,
} from "../../../../packages/content-schema/src/education-view.ts";
import type { educationLabels } from "./labels.ts";

export const element = <Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  text?: string,
) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
const list = (items: Node[], ordered = false) => {
  const node = element(ordered ? "ol" : "ul");
  for (const item of items) {
    const row = element("li");
    row.append(item);
    node.append(row);
  }
  return node;
};
const anchor = (href: string, text: string) => {
  const node = element("a", text);
  node.href = href;
  return node;
};
const facts = (pairs: [string, string][]) => {
  const node = element("dl");
  for (const [key, value] of pairs)
    node.append(element("dt", key), element("dd", value));
  return node;
};
const title = (row: Labelled) => {
  const node = element("bdi", row.title);
  node.lang = row.locale;
  return node;
};

export function renderEdition(
  output: HTMLElement,
  edition: Edition,
  asOf: string,
  prefix: string,
  t: ReturnType<typeof educationLabels>,
) {
  const heading = element("h2");
  heading.append(title(edition));
  const exact = editionKey(edition);
  const details = edition.curriculum ?? edition.exam!;
  const { period } = details;
  output.replaceChildren(
    heading,
    facts([
      [t.exact, exact],
      [t.region, territory(edition.scope)],
      [t.year, String(edition.year)],
      [t.author, edition.authority],
      [t.original, edition.locale],
      [t.stage, details.stage],
      [
        t.status,
        t[periodStatus(period, asOf)] +
          " · " +
          (period.review === "reviewed" ? t.reviewed : t.pendingReview),
      ],
      [t.effective, period.effectiveOn],
      [t.end, period.endsBefore ?? t.noEnd],
      [t.reviewedOn, period.reviewedOn],
      [t.version, period.sourceVersion],
      ...(edition.curriculum
        ? ([
            [t.institution, edition.curriculum.institution],
            [t.assessment, edition.curriculum.assessment],
          ] as [string, string][])
        : []),
    ]),
  );
  if (edition.translations.length) {
    output.append(
      element("h3", t.translation),
      list(
        edition.translations.map((entry) => {
          const name = title(entry);
          const item = element("span");
          item.append(
            name,
            ` · ${entry.locale} · ${t.revision} ${entry.revision}`,
          );
          return item;
        }),
      ),
    );
  } else if (edition.locale !== document.documentElement.lang)
    output.append(element("p", t.unavailableTranslation));
  if (edition.sources.length) {
    output.append(
      element("h3", t.source),
      list(
        edition.sources.map((source) => {
          const body = element("div");
          const address = new URL(source.locator);
          body.append(
            address.protocol === "https:"
              ? anchor(address.href, source.title)
              : element("span", source.title),
            element(
              "p",
              [
                source.publisher,
                source.publishedOn,
                source.accessedOn,
                source.license,
                source.attribution,
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          );
          return body;
        }),
      ),
    );
  }
  const filters = new URLSearchParams({
    library: "1",
    [edition.kind === "exam" ? "s-exam" : "s-curriculum"]: exact,
  });
  const matches = (kind?: string) => {
    const query = new URLSearchParams(filters);
    if (kind) query.set("s-kind", kind);
    return `${prefix}/search/?${query}`;
  };
  const context = new URLSearchParams({
    [edition.kind]: exact,
    title: edition.title,
    year: String(edition.year),
  });
  if (edition.scope.kind !== "international")
    context.set("country", edition.scope.country);
  if (edition.scope.kind === "subdivision")
    context.set("subdivision", edition.scope.subdivision);
  if (edition.curricula[0])
    context.set("curriculum", editionKey(edition.curricula[0]));
  output.append(
    list([
      ...(edition.kind === "curriculum"
        ? [anchor(matches(), t.search), anchor(matches("experiment"), t.labs)]
        : []),
      anchor(matches("question"), t.questions),
      anchor(`${prefix}/my-learning/planning/?${context}`, t.plan),
    ]),
  );
  if (edition.exam) {
    const exam = edition.exam;
    if (edition.examConcepts?.length)
      output.append(
        element("h3", t.units),
        list(
          edition.examConcepts.map((item) => {
            const node = element("span");
            node.append(
              title(item),
              ` · ${t.revision} ${item.revision}`,
              item.level === undefined ? "" : ` · LEVEL ${item.level}`,
            );
            return node;
          }),
        ),
      );
    if (
      exam.policy === "practice" &&
      edition.policies.length &&
      exam.questions &&
      exam.sections.length === 1
    ) {
      context.set("count", String(exam.questions));
      context.set("minutes", String(exam.duration));
      context.set(
        "sections",
        `overall,${exam.questions},${exam.sections[0]!.points / exam.questions},0,${exam.sections[0]!.minutes}`,
      );
      output.append(
        anchor(`${prefix}/my-learning/planning/exams/?${context}`, t.practice),
      );
    }
    const policy = {
      "official-verified": t.officialPolicy,
      practice: t.practiceScore,
      pending: t.noOfficialScore,
      protected: t.protected,
    }[exam.policy];
    output.append(
      element("h3", t.assessment),
      facts([
        [t.status, exam.origin === "official" ? t.official : t.independent],
        [t.policy, [policy, ...edition.policies.map(editionKey)].join(" · ")],
        [t.minutes, String(exam.duration)],
      ]),
      list(
        exam.sections.map((section) => {
          const block = element("div");
          block.append(
            element("h4", section.name),
            facts([
              [t.formats, section.formats.join(", ")],
              [t.minutes, String(section.minutes)],
              [t.points, String(section.points)],
              [t.partialCredit, section.partialCredit ? t.yes : t.no],
            ]),
          );
          return block;
        }),
      ),
      element("p", t.manual),
    );
  }
  if (edition.relatedEditions.length || edition.curricula.length)
    output.append(
      element("h3", t.related),
      list(
        [...edition.relatedEditions, ...edition.curricula].map((item) =>
          element("span", `${item.title} · ${editionKey(item)}`),
        ),
      ),
    );
  if (edition.kind === "curriculum") {
    output.append(element("h3", t.sequence));
    if (!edition.mappings.length) output.append(element("p", t.pendingReview));
    const alignments = {
      "one-to-one": t.oneToOne,
      "one-to-many": t.oneToMany,
      "many-to-one": t.manyToOne,
      partial: t.partial,
      none: t.noMatch,
      pending: t.uncertain,
    };
    for (const mapping of edition.mappings) {
      const alignment = mapping.alignment;
      output.append(
        element("h4", `${mapping.stage} · ${alignment?.subject ?? t.units}`),
      );
      if (alignment)
        output.append(
          facts([
            [t.relation, alignments[alignment.relation]],
            [t.level, alignment.levels.join(", ") || "—"],
            [t.depth, alignment.depth],
            [t.basis, alignment.basis],
            [t.limitations, alignment.limitations],
          ]),
        );
      if (mapping.objectives.length)
        output.append(
          element("p", t.objective),
          list(mapping.objectives.map(title)),
        );
      output.append(
        list(
          mapping.sequence.map((item) => {
            const entry = element("div");
            entry.append(title(item), ` · ${t.revision} ${item.revision}`);
            if (item.prerequisites.length)
              entry.append(
                element(
                  "p",
                  `${t.prerequisite} · ${item.prerequisites.map(({ title }) => title).join(", ")}`,
                ),
              );
            return entry;
          }),
          true,
        ),
      );
    }
  }
}

export function renderComparison(
  output: HTMLElement,
  left: Edition | undefined,
  right: Edition | undefined,
  t: ReturnType<typeof educationLabels>,
) {
  output.replaceChildren();
  if (!left || !right) return;
  output.append(element("h2", t.differences), element("p", t.scopeNote));
  const rows = compareEditions(left, right);
  if (!rows?.length) {
    output.append(element("p", t.moreData));
    return;
  }
  output.append(
    list(
      rows.map((item) => {
        const row = element("div");
        row.append(
          title((item.left ?? item.right)!.row),
          facts([
            [
              t.status,
              item.left && item.right
                ? t.both
                : `${item.left ? t.right : t.left} · ${t.notListed}`,
            ],
            [t.left, item.left?.positions.join("; ") ?? t.notListed],
            [t.right, item.right?.positions.join("; ") ?? t.notListed],
          ]),
        );
        return row;
      }),
    ),
  );
}
