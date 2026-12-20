import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import type {
  GradingCells,
  GradingExplanation,
  GradingRule,
} from "../../packages/content-schema/src/grading.ts";
import { record, ref } from "./content-engine.ts";
import { questionRecords } from "./questions.ts";

const textRule = {
  kind: "text",
  normalization: "NFC",
  trim: true,
  ignoreCase: false,
  ignorePunctuation: false,
} as const;
const numberRule = { kind: "numeric", decimal: "dot" } as const;
const multiple = {
  kind: "multiple",
  method: "proportional",
  penalty: 1,
} as const;
const manual = { kind: "manual" } as const;
const choice = { kind: "choice" } as const;
const cells = (
  keys: string[],
  match: "id" | "text" | "number" = "id",
): GradingRule => ({
  kind: "cells",
  method: "weighted",
  penalty: 0,
  slots: keys.map((id) => ({ id, points: id === "first" ? 2 : 1, match })),
});
type Sample = {
  rule: GradingRule;
  idea: string;
  steps: string[];
  cells?: GradingCells;
  variants?: string[];
  criteria?: string[];
};
const examples: Sample[] = [
  {
    rule: choice,
    idea: "Compare fractions with a common denominator.",
    steps: [
      "Write one half as three sixths.",
      "Write one third as two sixths.",
      "Three sixths is larger.",
    ],
  },
  {
    rule: multiple,
    idea: "The figure describes a synthetic sample.",
    steps: [
      "Count the three plotted positions.",
      "Read the source note.",
      "A synthetic sample does not establish a population claim.",
    ],
  },
  {
    rule: {
      ...numberRule,
      unit: { expected: "m/s", required: false, convert: true },
    },
    idea: "Speed is distance divided by time.",
    steps: [
      "Use the total distance, 24 metres.",
      "Divide by 6 seconds to get 4 m/s.",
      "Multiplying by 3.6 gives 14.4 km/h.",
    ],
  },
  {
    rule: numberRule,
    idea: "The subscript counts atoms per molecule.",
    steps: [
      "Each CO₂ molecule represents two oxygen atoms.",
      "Multiply two per molecule by two molecules.",
    ],
  },
  {
    rule: cells(["nucleus", "cytosol"]),
    cells: { nucleus: ["structure"], cytosol: ["fluid"] },
    idea: "Identify the cellular structure and the fluid separately.",
    steps: [
      "The nucleus is a membrane-bound structure.",
      "Cytosol is the fluid component.",
    ],
  },
  {
    rule: choice,
    idea: "Use the labels in the schematic legend.",
    steps: [
      "Locate the first labelled region.",
      "Locate the separately labelled second region.",
    ],
  },
  {
    rule: manual,
    idea: "A diagram conveys a model. A measurement reports observations.",
    steps: [
      "Describe a schematic as a simplified representation.",
      "Identify a quantity and units an observation could report.",
    ],
    criteria: [
      "Distinguish schematic from observation",
      "Name a measurable quantity",
    ],
  },
  {
    rule: cells(["first", "second"], "number"),
    cells: { first: ["2"], second: ["3"] },
    idea: "Use the order of the two measurements.",
    steps: [
      "Read the first measurement as 2 A.",
      "Read the second measurement as 3 A.",
    ],
  },
  {
    rule: textRule,
    variants: ["three", "Three"],
    idea: "Each entry in the array consumes one iteration.",
    steps: [
      "Read the values 2, 4 and 6.",
      "Count one loop body execution per value.",
    ],
  },
  {
    rule: manual,
    idea: "Describe a feature you can hear or read in the transcript.",
    steps: [
      "Identify the sustained pitch.",
      "Describe the tone without guessing at a speaker or language.",
    ],
    criteria: [
      "Describe a perceptible feature",
      "Ground the description in the tone or transcript",
    ],
  },
  {
    rule: cells(["vowel"], "text"),
    cells: { vowel: ["a"] },
    idea: "Use the exact IPA character shown.",
    steps: [
      "Read the symbol between the slashes.",
      "Preserve the character rather than substituting a similar vowel symbol.",
    ],
  },
  {
    rule: cells(["collect", "review", "publish"]),
    cells: { collect: ["collect"], review: ["review"], publish: ["publish"] },
    idea: "The archive gives a sequence with dated evidence.",
    steps: [
      "Collection took place in 1900.",
      "Review followed in 1950.",
      "Publication followed in 1951.",
    ],
  },
  {
    rule: cells(["population", "density"]),
    cells: { population: ["people"], density: ["per-area"] },
    idea: "Density is a ratio with an area denominator.",
    steps: [
      "Match the count with people.",
      "Match density with people per unit area.",
    ],
  },
  {
    rule: { kind: "symbolic", form: "polynomial", variable: "q" },
    idea: "Twice a quantity means multiplying by two.",
    steps: ["Use q for quantity.", "Multiply it by 2 to obtain 2q."],
  },
  {
    rule: manual,
    idea: "Trace each amount back to its source.",
    steps: [
      "Compare the transaction identifiers and dates.",
      "Reconcile the figures against the original entries.",
      "Record the evidence for any adjustment.",
    ],
    criteria: [
      "Identify source records",
      "Describe reconciliation and evidence",
    ],
  },
  {
    rule: manual,
    idea: "An effective date identifies which historical wording applies.",
    steps: [
      "Find the date for the facts being discussed.",
      "Compare it with the effective period of the fictional charter.",
    ],
    criteria: [
      "Identify temporal applicability",
      "Separate historical from current interpretation",
    ],
  },
  {
    rule: manual,
    idea: "Scale and orientation provide comparison information.",
    steps: [
      "Read the orientation indicator before comparing positions.",
      "Use scale information only where the illustration supplies it.",
    ],
    criteria: [
      "Explain scale or orientation",
      "Explain a possible interpretation error",
    ],
  },
  {
    rule: manual,
    idea: "Describe the composition using the image or its text alternative.",
    steps: [
      "Identify the vertical divisions.",
      "Describe their relation to the full width.",
    ],
    criteria: [
      "Identify the visible divisions",
      "Describe the spatial relation",
    ],
  },
  {
    rule: numberRule,
    idea: "Add the two allocations in the same unit.",
    steps: ["Read the allocations of 6 and 4.", "Add them to get 10."],
  },
  {
    rule: cells(["inspect", "perform", "record"]),
    cells: { inspect: ["inspect"], perform: ["perform"], record: ["record"] },
    idea: "The procedure specifies a before and after relationship.",
    steps: [
      "Inspect before starting.",
      "Carry out the task.",
      "Record the result afterward.",
    ],
  },
  {
    rule: multiple,
    idea: "Evidence supports observable actions.",
    steps: [
      "The scenario explicitly shows grouping.",
      "It explicitly shows an explanation.",
      "It does not verify mastery of every concept.",
    ],
  },
  {
    rule: cells(["first", "second"], "number"),
    cells: { first: ["4"], second: ["7"] },
    idea: "The first row has an ordered pair of cells.",
    steps: ["Enter 4 in the first cell.", "Enter 7 in the second cell."],
  },
  {
    rule: manual,
    idea: "Disjointness means an empty intersection.",
    steps: [
      "Suppose a shared element exists.",
      "It would belong to the intersection.",
      "That contradicts disjointness.",
    ],
    criteria: [
      "Use the definition of disjointness",
      "Explain the contradiction",
    ],
  },
];

export function gradingRecords(
  disciplines: ContentRecord[],
  png: Record<string, unknown>,
  wav: Record<string, unknown>,
  includeReviewSample = false,
) {
  const originals = questionRecords(disciplines, png, wav);
  const excluded = new Set([
    "hint:dev07-private",
    "answer-explanation:dev07-private",
    "media-reference:dev07-answer-only",
  ]);
  const rename = (id: string) => id.replace(":dev07-", ":dev08-");
  const items = originals
    .filter(({ id }) => !excluded.has(id))
    .map((item) => ({
      ...item,
      id: rename(item.id),
      links: item.links
        .filter(({ target }) => !excluded.has(target.id))
        .map(({ role, target }) =>
          ref(role, { ...target, id: rename(target.id) }),
        ),
    }));
  const exact = new Map(items.map((item) => [item.id, item]));
  if (includeReviewSample) {
    const originalFraction = exact.get("question:dev08-1")!;
    const relatedAnswer = record("answer:dev08-review-fractions", "answer", {
      response: "3",
    });
    const relatedQuestion = record(
      "question:dev08-review-fractions",
      "question",
      {
        type: "numeric",
        prompt:
          "What numerator do you write for three eighths when comparing it with one fourth using eighths?",
        practice: { level: 2, difficulty: "standard" },
      },
      {
        title: "Compare eighths and quarters",
        disciplines: originalFraction.disciplines,
        links: [
          ...originalFraction.links.filter(({ role }) =>
            ["topic", "unit", "course", "concept", "objective"].includes(role),
          ),
          ref("answer", relatedAnswer),
        ],
      },
    );
    items.push(relatedQuestion, relatedAnswer);
    exact.set(relatedAnswer.id, relatedAnswer);
  }
  const additions: ContentRecord[] = [];
  const fractionFigure = record(
    "diagram:dev08-fraction-bars",
    "diagram",
    {
      alt: "Two equal bars. The first bar marks one half. The second bar marks one third.",
      caption: "Comparing one half and one third with equal-length bars",
      description:
        "The first division is at the midpoint of the upper bar. The first division of the lower bar is a third of its length.",
      drawing: {
        width: 200,
        height: 64,
        scaleNote: "Both bars use the same scale.",
        shapes: [
          {
            type: "polygon",
            points: [
              [10, 7],
              [190, 7],
              [190, 25],
              [10, 25],
            ],
            label: "Upper bar, one whole",
          },
          {
            type: "line",
            from: [100, 7],
            to: [100, 25],
            label: "Halfway mark",
          },
          {
            type: "polygon",
            points: [
              [10, 39],
              [190, 39],
              [190, 57],
              [10, 57],
            ],
            label: "Lower bar, one whole",
          },
          {
            type: "line",
            from: [70, 39],
            to: [70, 57],
            label: "First third mark",
          },
          {
            type: "line",
            from: [130, 39],
            to: [130, 57],
            label: "Second third mark",
          },
        ],
      },
    },
    { title: "Equal-length fraction bars" },
  );
  additions.push(fractionFigure);
  for (const question of items.filter(
    ({ kind, id }) => kind === "question" && id !== "question:dev08-restricted",
  )) {
    const suffix = question.id.split("dev08-")[1]!;
    const answer = exact.get(
      question.links.find(({ role }) => role === "answer")!.target.id,
    )!;
    const sample: Sample =
      examples[Number(suffix) - 1] ??
      (suffix === "review-fractions"
        ? {
            rule: numberRule,
            idea: "Compare equal-size parts before comparing the numerators.",
            steps: [
              "One fourth equals two eighths.",
              "Three eighths has numerator three.",
              "Three eighths is larger than two eighths.",
            ],
          }
        : suffix === "preschool"
          ? {
              rule: choice,
              idea: "Count the object once.",
              steps: ["Name the number one."],
            }
          : {
              rule: textRule,
              idea: "Find the review event in the passage.",
              steps: [
                "Identify the event in the second sentence.",
                "Copy the year 1950.",
              ],
            });
    if (sample.cells) answer.data = { ...answer.data, cells: sample.cells };
    if (sample.variants)
      answer.data = { ...answer.data, accepted: sample.variants };
    const feedback: GradingExplanation = {
      answer:
        suffix === "1"
          ? String.raw`\`math:\frac{1}{2}\``.replaceAll("\\`", "`")
          : String(answer.data.response),
      keyIdea: sample.idea,
      steps: sample.steps,
    };
    if (suffix === "1") {
      feedback.alternatives = [
        "Draw equal-size bars and divide them into two and three equal parts.",
      ];
      feedback.misconceptions = [
        {
          code: "choices",
          text: "For equal numerators of positive unit fractions, larger denominators produce smaller parts.",
        },
      ];
    }
    if (sample.rule.kind === "manual")
      feedback.review = "Synthetic self-review model for this exercise.";
    const explanation = record(
      "answer-explanation:dev08-" + suffix,
      "answerExplanation",
      {
        body: sample.steps.join("\n\n"),
        format: "markdown",
        feedback,
      },
      {
        links: suffix === "1" ? [ref("media", fractionFigure)] : [],
      },
    );
    answer.links.push(ref("explanation", explanation));
    const rubric =
      sample.criteria &&
      record("rubric:dev08-" + suffix, "rubric", {
        criteria: sample.criteria.map((label, index) => ({
          label,
          weight: 1,
          description: sample.steps[index]!,
        })),
      });
    const curriculum = question.links.find(
      ({ role }) => role === "curriculum",
    )?.target;
    const exam = question.links.find(({ role }) => role === "exam")?.target;
    const policy = record(
      "grading-contract:dev08-" + suffix,
      "gradingContract",
      {
        engine:
          sample.rule.kind === "numeric"
            ? "numeric-tolerance"
            : sample.rule.kind === "symbolic" || sample.rule.kind === "manual"
              ? sample.rule.kind
              : "exact",
        policy: {
          version: 1,
          rule: sample.rule,
          maximum: 4,
          effectiveOn: "2026-01-01",
          endsBefore: suffix === "16" ? "2027-01-01" : undefined,
          reveal: suffix === "16" ? "submitted" : "study",
          curriculum,
          exam,
          year: curriculum ? 2026 : undefined,
        },
      },
      {
        scope: question.scope,
        links: [
          ...(rubric ? [ref("rubric", rubric)] : []),
          ...(curriculum ? [ref("curriculum", curriculum)] : []),
          ...(exam ? [ref("exam", exam)] : []),
        ],
      },
    );
    question.links.push(ref("grading", policy));
    if (suffix === "1") question.links.push(ref("misconception", explanation));
    additions.push(explanation, policy, ...(rubric ? [rubric] : []));
    if (suffix === "2") {
      const variant = record(
        "grading-contract:dev08-jp-sample",
        "gradingContract",
        {
          engine: "exact",
          policy: {
            version: 1,
            rule: { ...multiple, method: "exact" },
            maximum: 4,
            effectiveOn: "2026-01-01",
            endsBefore: "2027-01-01",
            reveal: "submitted",
            curriculum: { id: "curriculum:dev08-regional", revision: 1 },
            exam: { id: "exam-framework:dev08-regional", revision: 1 },
            year: 2026,
          },
        },
        {
          title: "Synthetic Japanese policy (2026)",
          scope: { kind: "country", country: "JP" },
          links: [
            ref("curriculum", exact.get("curriculum:dev08-regional")!),
            ref("exam", exact.get("exam-framework:dev08-regional")!),
          ],
        },
      );
      question.links.push(ref("gradingAlternative", variant));
      additions.push(variant);
    }
    if (suffix === "1") {
      const hint = record("hint:dev08-common-denominator", "hint", {
        clue: "Can you rewrite both fractions with the same denominator?",
        order: 1,
        beforeSubmit: true,
      });
      const next = record("hint:dev08-fraction-sixths", "hint", {
        clue: "Try a denominator divisible by both 2 and 3.",
        order: 2,
        beforeSubmit: true,
      });
      question.links.push(ref("hint", hint), ref("hint", next));
      additions.push(hint, next);
      const translatedFeedback: GradingExplanation = {
        answer: feedback.answer,
        keyIdea: "分母をそろえて二つの分数を比べます。",
        steps: [
          "2分の1を6分の3に直します。",
          "3分の1を6分の2に直します。",
          "6分の3のほうが大きくなります。",
        ],
        alternatives: [
          "同じ長さの棒を描いて、二等分した場合と三等分した場合を比べます。",
        ],
        misconceptions: [
          {
            code: "choices",
            text: "分子が同じ正の単位分数では、分母が大きいほど一つ分が小さくなります。",
          },
        ],
      };
      additions.push(
        record(
          "translation:dev22-fixture-fraction-ja",
          "translation",
          {
            translatedTitle: "二つの分数を比べる",
            body: "`math:\\frac{1}{2}` と `math:\\frac{1}{3}` を比べ、大きいほうを選びましょう。",
            format: "markdown",
            terminology: ["分数"],
            questionChoices: [
              { id: "third", text: "3分の1" },
              { id: "half", text: "2分の1" },
            ],
          },
          { locale: "ja", links: [ref("original", question)] },
        ),
        record(
          "translation:dev22-fixture-fraction-feedback-ja",
          "translation",
          {
            translatedTitle: "分母をそろえる解き方",
            body: translatedFeedback.steps.join("\n\n"),
            format: "markdown",
            terminology: ["分母"],
            feedback: translatedFeedback,
          },
          { locale: "ja", links: [ref("original", explanation)] },
        ),
        record(
          "translation:dev22-fixture-fraction-hint-ja",
          "translation",
          {
            translatedTitle: "ヒント",
            body: "二つの分数を同じ分母で表せますか。",
            terminology: ["分母"],
          },
          { locale: "ja", links: [ref("original", hint)] },
        ),
      );
    }
  }
  return [...items, ...additions];
}
