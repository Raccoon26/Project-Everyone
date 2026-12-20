import foundation from "../../content/foundation/registry.json" with { type: "json" };
import {
  addRevision,
  day,
  record,
  ref,
  reviewed,
  target,
} from "./content-engine.ts";
import type { Registry } from "../../packages/content-schema/src/model.ts";

export const testTitle = "DEV05_SYNTHETIC";
export const reviewRelease = {
  id: "learning-review",
  asOf: "2026-06-01",
  channel: "test",
} as const;

export function textbookFixture(
  extraRecords?: (
    disciplines: Registry["records"],
    existing: Registry["records"],
  ) => Registry["records"],
) {
  const disciplines = [
    ...foundation.disciplines,
    { id: "discipline:23", name: "Systems of classification" },
  ].map(({ id, name }) =>
    record(
      id,
      "discipline",
      { intro: "Synthetic learning index for " + name },
      { title: name },
    ),
  );
  const math = disciplines[0]!;
  const physics = disciplines[2]!;
  const languages = disciplines[9]!;
  const history = disciplines[11]!;
  const law = disciplines[15]!;
  const novel = disciplines.at(-1)!;
  const subjectTopic = record(
    "topic:reader-samples",
    "topic",
    { intro: "Synthetic subtopic" },
    { title: "Illustrative reasoning", links: [ref("subject", math)] },
  );
  const example = record(
    "example:grid-walk",
    "example",
    {
      body: "1. Start with two squares.\n2. Add one square on the right.\n3. Count the three squares.",
      format: "markdown",
    },
    { title: "Worked example: three squares" },
  );
  const solution = record(
    "answer-explanation:grid-walk",
    "answerExplanation",
    {
      body: "1. Count two squares in the left group.\n2. Count one square in the right group.\n3. Add the two group totals.",
      format: "markdown",
    },
    { title: "Worked solution" },
  );
  const alternative = record(
    "answer-explanation:grid-walk-alternate",
    "answerExplanation",
    {
      body: "1. Start at the left edge.\n2. Move across the row, counting each square once.",
      format: "markdown",
    },
    { title: "Count in one pass" },
  );
  example.links.push(
    ref("solution", solution),
    ref("alternativeSolution", alternative),
  );
  const baseConcept = record(
    "concept:position",
    "concept",
    { summary: "A position distinguishes one place in a row.", level: 1 },
    { title: "Position", disciplines: [math.id] },
  );
  const concept = record(
    "concept:counting",
    "concept",
    {
      summary: "Counting assigns ordered words to distinct objects.",
      level: 1,
    },
    {
      title: "Counting distinct objects",
      disciplines: [math.id, physics.id],
      links: [ref("prerequisite", baseConcept), ref("related", baseConcept)],
    },
  );
  const chapter = record(
    "unit:patterns",
    "unit",
    { summary: "These pages provide a sample chapter and its sections." },
    { title: "Chapter 1 · Patterns" },
  );
  const section = record(
    "unit:rows",
    "unit",
    { summary: "Current section in the textbook tree." },
    { title: "Section 1 · Rows", links: [ref("parent", chapter)] },
  );
  const first = record(
    "unit:counting",
    "unit",
    {
      summary: "Read the synthetic lesson, then compare the worked example.",
      level: 1,
    },
    {
      title: "Counting objects",
      disciplines: [math.id],
      links: [ref("parent", section), ref("concept", concept)],
    },
  );
  const objective = record(
    "learning-objective:count",
    "learningObjective",
    { outcome: "Tell apart a group and the objects it contains." },
    { title: "One-to-one counting" },
  );
  const prior = record(
    "prerequisite:position-in-row",
    "prerequisite",
    { reason: "Recognizing a position helps avoid counting a square twice." },
    {
      title: "Why position matters",
      links: [ref("from", first), ref("requires", baseConcept)],
    },
  );
  const easy = record(
    "explanation:count-easy",
    "explanation",
    {
      body: "Touch each square once as you count. Stop when there are no squares left.",
      level: "easy",
      segment: "count",
      format: "text",
    },
    { title: "Count each square once" },
  );
  const oldExplanation = record(
    "explanation:count-standard",
    "explanation",
    {
      body: "## Grouping\n\nLook at each arrangement.",
      level: "standard",
      format: "markdown",
      segment: "grouping",
    },
    { title: "Grouping objects" },
  );
  const standard = addRevision(oldExplanation, {
    change: "explanation",
    impact: "relearn",
    relearn: true,
    data: {
      ...oldExplanation.data,
      body: [
        "## Grouping and counting",
        "When each object is counted **once**, separating it into small groups preserves the total.",
        "> Name each object one time.",
        "| Group | Number of squares |\n| --- | --- |\n| Left | 2 |\n| Right | 1 |",
        "### Recording the count",
        "```text\nleft = 2\nright = 1\n```",
        "```math\nn = n_1 + n_2\n```",
        "![Three squares arranged in two groups](https://example.invalid/never-loaded.png)",
        "[Reference note](https://example.invalid/reader-note)",
      ].join("\n\n"),
    },
  });
  const expert = record(
    "explanation:count-expert",
    "explanation",
    {
      level: "expert",
      format: "markdown",
      body: "## A one-to-one assignment\n\nA finite set of objects can be assigned consecutive positions. Changing the order changes the assignment but preserves the number of positions.",
    },
    { title: "Expert explanation" },
  );
  const ko = record(
    "translation:count-standard-ko",
    "translation",
    {
      translatedTitle: "묶어서 세기",
      body: "## 묶어서 세기\n\n물체를 한 번씩 세면 묶음을 바꾸어도 전체 개수는 같습니다.\n\n```math\nn = n_1 + n_2\n```",
      format: "markdown",
      segment: "grouping",
      terminology: ["묶음"],
    },
    {
      title: "Korean reader sample",
      locale: "ko",
      links: [ref("original", standard)],
    },
  );
  const ar = record(
    "translation:count-standard-ar",
    "translation",
    {
      translatedTitle: "العد بالمجموعات",
      body: "## ترتيب الأشياء\n\nنعد كل شكل مرة واحدة.\n\n```math\nn = n_1 + n_2\n```",
      format: "markdown",
      segment: "grouping",
      terminology: ["مجموعة"],
    },
    {
      title: "Arabic reader sample",
      locale: "ar",
      links: [ref("original", standard)],
    },
  );
  const stale = record(
    "translation:count-standard-old-ja",
    "translation",
    {
      translatedTitle: "まとまりを数える",
      body: "古い改訂の確認用データです。",
      segment: "grouping",
      terminology: ["まとまり"],
    },
    {
      title: "Historical Japanese reader sample",
      locale: "ja",
      links: [ref("original", oldExplanation)],
    },
  );
  const definition = record(
    "definition:finite-groups",
    "definition",
    { body: "A group is a collection considered together." },
    { title: "Definition: group", links: [ref("concept", concept)] },
  );
  const summary = record(
    "summary:counting-once",
    "summary",
    {
      body: "Order can change. Counting each object once keeps the total the same.",
    },
    { title: "Key points" },
  );
  const glossary = record(
    "glossary:total",
    "glossary",
    {
      term: "Total",
      definition: "The number of objects counted across all the groups.",
    },
    { title: "Total" },
  );
  const glossaryKo = record(
    "translation:glossary-total-ko",
    "translation",
    {
      translatedTitle: "총개수",
      body: "모든 묶음에서 센 물체의 수입니다.",
      terminology: ["총개수"],
    },
    {
      title: "Korean glossary sample",
      locale: "ko",
      links: [ref("original", glossary)],
    },
  );
  const reference = record(
    "reference:count-note",
    "reference",
    {
      note: "Reference placeholder for local renderer testing.",
      locator: "https://example.invalid/synthetic-note",
    },
    { title: "Attribution and references sample" },
  );
  const image = record(
    "image:square-layout",
    "image",
    {
      format: "png",
      alt: "Three squares, two to the left and one to the right.",
      locator: "https://example.invalid/no-image.png",
    },
    { title: "Square layout" },
  );
  const practice = record(
    "question:counting-followup",
    "question",
    { prompt: "FIXTURE_UNEXAMINED_PROMPT", type: "numeric" },
    { title: "Counting practice reference" },
  );
  first.links.push(ref("objective", objective), ref("prerequisite", prior));
  const current = addRevision(first, {
    impact: "relearn",
    relearn: true,
    change: "academic-correction",
    links: [
      ...first.links.filter((item) => item.role !== "prerequisite"),
      ...[
        easy,
        standard,
        expert,
        definition,
        example,
        summary,
        glossary,
        reference,
      ].map((item) => ref("material", item)),
      ref("media", image),
      ref("question", practice),
    ],
  });
  const currentPrior = addRevision(prior, {
    links: [ref("from", current), ref("requires", baseConcept)],
  });
  current.links.push(ref("prerequisite", currentPrior));
  const old = {
    ...first,
    links: [...first.links, ref("material", oldExplanation)],
  };
  const withdrawn = record(
    "unit:withdrawn-proof",
    "unit",
    { summary: "WITHDRAWN_BODY_SHALL_NOT_RENDER" },
    { title: "Withdrawn example" },
  );
  const mathematics = record("course:reader-math", "course", courseData(1), {
    title: "Foundations of counting",
    disciplines: [math.id],
    links: [
      ref("subject", math),
      ref("topic", subjectTopic),
      ...[chapter, section, current].map((item) => ref("units", item)),
    ],
  });
  const textbookJa = record(
    "translation:dev22-fixture-reader-math-ja",
    "translation",
    {
      translatedTitle: "数えることの基礎",
      body: "表示機能の確認に使う架空の教科書です。",
      terminology: ["数える"],
    },
    { locale: "ja", links: [ref("original", mathematics)] },
  );
  const unitJa = record(
    "translation:dev22-fixture-counting-ja",
    "translation",
    {
      translatedTitle: "ものの数を数える",
      body: "確認用の単元を読んでから、例題と比べましょう。",
      terminology: ["ものの数"],
    },
    { locale: "ja", links: [ref("original", current)] },
  );

  const proof = record(
    "proof:toy-correspondence",
    "proof",
    {
      format: "markdown",
      body: [
        "## A correspondence",
        "Let a finite set have two enumerations. Under a one-to-one correspondence the same positions are used.",
        "### Substituting a new order",
        "Take the function that sends each object to its position. This supplies the elementary proof pattern.",
        "If an object is repeated the distinctness assumption fails. The conclusion depends on that assumption.",
        "An extended source uses a footnote marker.[^specimen]",
        "[^specimen]: Synthetic text-only review specimen.",
      ].join("\n\n"),
    },
    {
      title: "Proof structure",
      links: [ref("concept", concept), ref("prerequisite", baseConcept)],
    },
  );
  const rigorous = record(
    "unit:finite-correspondence",
    "unit",
    {
      summary: "A technical proof example that retains its assumptions.",
      level: 6,
    },
    {
      title: "A rigorous correspondence",
      links: [ref("material", proof), ref("concept", concept)],
    },
  );
  const advanced = record("course:reader-proof", "course", courseData(6), {
    title: "Proof and correspondence",
    links: [
      ref("subject", math),
      ref("units", rigorous),
      ref("units", current),
    ],
  });

  const theory = record(
    "explanation:model-motion",
    "explanation",
    {
      body: "## Assumptions\n\nThis simple diagram assumes a closed track and equal time intervals.",
      role: "theory",
      format: "markdown",
    },
    { title: "Motion on a marked track" },
  );
  const application = record(
    "example:motion-observation",
    "example",
    {
      body: "Observe a toy slider from the same position each time.",
      role: "application",
    },
    { title: "Observation example" },
  );
  const module = record(
    "experiment-module:toy-slider",
    "experimentModule",
    {
      moduleKey: "toy",
      contractVersion: 1,
      description: "Future simulator contract only.",
    },
    { title: "Slider module" },
  );
  const experiment = record(
    "experiment:toy-slider",
    "experiment",
    {
      objective: "Observe position",
      description: "A synthetic reference without a running simulation.",
    },
    { title: "Slider experiment reference", links: [ref("module", module)] },
  );
  const motion = record(
    "unit:motion-observation",
    "unit",
    {
      summary: "Read an observation with clearly stated assumptions.",
      level: 4,
    },
    {
      title: "Motion observation",
      links: [
        ref("material", theory),
        ref("material", application),
        ref("experiment", experiment),
        ref("concept", concept),
      ],
    },
  );
  const physical = record("course:reader-physics", "course", courseData(4), {
    title: "Observation and models",
    links: [ref("subject", physics), ref("units", motion)],
  });

  const language = record(
    "explanation:word-order",
    "explanation",
    {
      body: "## Word order\n\nIn this English example a subject precedes the verb: **The bird sings.**",
      format: "markdown",
      segment: "words",
    },
    { title: "Sentence pattern" },
  );
  const languageKo = record(
    "translation:word-order-ko",
    "translation",
    {
      translatedTitle: "문장 배열",
      body: "## 문장 배열\n\n영어 예문에서 주어가 동사 앞에 옵니다.",
      format: "markdown",
      segment: "words",
      terminology: ["주어"],
    },
    {
      title: "Korean parallel pattern",
      locale: "ko",
      links: [ref("original", language)],
    },
  );
  const grammar = record(
    "unit:word-order",
    "unit",
    {
      summary:
        "Compare an original grammar explanation and its verified test translation.",
    },
    {
      title: "Sentence pattern exercise",
      targetLocale: "en",
      links: [ref("material", language), ref("material", glossary)],
    },
  );
  const linguistics = record(
    "course:reader-language",
    "course",
    courseData(3),
    {
      title: "Language patterns",
      links: [ref("subject", languages), ref("units", grammar)],
    },
  );

  const historyNote = record(
    "explanation:history-records",
    "explanation",
    {
      format: "markdown",
      body: "## Fictional archive\n\nThe entry records a location and a time.\n\n### Evidence and interpretation\n\nWhich statements follow from the record? Which are questions for another source?",
    },
    { title: "Reading an archive" },
  );
  const interpretation = record(
    "example:archive-interpretation",
    "example",
    { body: "Read the entry and separate observations from inferences." },
    { title: "Worked example: classify the evidence" },
  );
  const interpretationSolution = record(
    "answer-explanation:archive-interpretation",
    "answerExplanation",
    {
      body: "1. Copy the reported time and place.\n2. Identify the conclusion that would require a second source.",
      format: "markdown",
    },
    { title: "Document each kind of claim" },
  );
  interpretation.links.push(ref("solution", interpretationSolution));
  const events = record(
    "unit:archives",
    "unit",
    { summary: "Distinguish recorded observations from an interpretation." },
    {
      title: "A fictional historical archive",
      links: [
        ref("material", historyNote),
        ref("material", interpretation),
        ref("material", reference),
      ],
    },
  );
  const humanities = record("course:reader-history", "course", courseData(4), {
    title: "Records and interpretations",
    links: [ref("subject", history), ref("units", events)],
  });

  const jurisdiction = record(
    "jurisdiction:review-jp",
    "jurisdiction",
    { authority: "Synthetic, for rendering validation", code: "JP-fixture" },
    { title: "Synthetic jurisdiction" },
  );
  const region = record(
    "regional-content:synthetic-jp",
    "regionalContent",
    {
      domain: "law",
      instrument: "Synthetic policy",
      body: "HIGH_RISK_SYNTHETIC_BODY_SHALL_NOT_RENDER",
      dates: {
        asOf: "2026-01-01",
        effectiveOn: "2026-01-01",
        endsBefore: "2026-05-01",
        reviewedOn: "2026-01-01",
        reviewBy: "2026-06-15",
      },
    },
    {
      title: "Synthetic expired policy",
      scope: { kind: "subdivision", country: "JP", subdivision: "JP-13" },
      links: [ref("jurisdiction", jurisdiction)],
    },
  );
  const localUnit = record(
    "unit:reading-dates",
    "unit",
    {
      summary:
        "The dates below are synthetic and are used to exercise the regional view.",
    },
    { title: "Reading validity dates", links: [ref("material", region)] },
  );
  const regional = record("course:reader-region", "course", courseData(5), {
    title: "Jurisdiction and dates",
    links: [ref("subject", law), ref("units", localUnit)],
  });

  const longBody = Array.from(
    { length: 64 },
    (_, i) =>
      "## Reading sample " +
      (i + 1) +
      "\n\n" +
      "This synthetic long reading sample links repeated ideas without loading the surrounding textbook. ".repeat(
        5,
      ) +
      "個々の分類と順序を比較します。 구조가 달라도 같은 학습 렌더러로 읽을 수 있습니다。\n\n[Reference](https://example.invalid/catalog)",
  ).join("\n\n");
  const long = record(
    "explanation:reader-long",
    "explanation",
    { body: longBody, format: "markdown" },
    { title: "Extended reading", disciplines: [novel.id] },
  );
  const extendedExamples = Array.from({ length: 12 }, (_, index) =>
    record(
      "example:classification-check-" + (index + 1),
      "example",
      { body: "Synthetic example for loading and indexing measurements." },
      {
        title: "Classification example " + (index + 1),
        disciplines: [novel.id],
      },
    ),
  );
  const extendedReferences = Array.from({ length: 12 }, (_, index) =>
    record(
      "reference:classification-check-" + (index + 1),
      "reference",
      {
        note: "Synthetic reference for loading and indexing.",
        locator: "https://example.invalid/source/" + (index + 1),
      },
      {
        title: "Classification reading " + (index + 1),
        disciplines: [novel.id],
      },
    ),
  );
  const extendedConcepts = Array.from({ length: 10 }, (_, index) =>
    record(
      "concept:classification-check-" + (index + 1),
      "concept",
      { summary: "Synthetic related concept for navigation measurements." },
      {
        title: "Classification relation " + (index + 1),
        disciplines: [novel.id],
      },
    ),
  );
  const longUnit = record(
    "unit:classifying",
    "unit",
    {
      summary: "A long mixed-language specimen for the new discipline.",
      level: 9,
    },
    {
      title: "Classifying and organizing",
      links: [
        ref("material", long),
        ref("concept", concept),
        ...[...extendedExamples, ...extendedReferences].map((item) =>
          ref("material", item),
        ),
        ...extendedConcepts.map((item) => ref("related", item)),
      ],
    },
  );
  const added = record("course:reader-new-field", "course", courseData(9), {
    title: "Classification methods",
    links: [ref("subject", novel), ref("units", longUnit)],
  });

  const occupied = new Set([
    math.id,
    physics.id,
    languages.id,
    history.id,
    law.id,
    novel.id,
  ]);
  const additions = disciplines
    .filter(({ id }) => !occupied.has(id))
    .flatMap((discipline) => {
      const id = discipline.id.split(":")[1];
      const explanation = record(
        "explanation:coverage-" + id,
        "explanation",
        {
          body: "Synthetic text used to verify that the common block renderer works with this field.",
        },
        { title: "Common reader example" },
      );
      const unit = record(
        "unit:coverage-" + id,
        "unit",
        { summary: "Synthetic compatibility sample." },
        {
          title: discipline.title + " · Reader sample",
          links: [ref("material", explanation)],
        },
      );
      const course = record("course:reader-" + id, "course", courseData(0), {
        title: discipline.title + " · Compatibility",
        links: [ref("subject", discipline), ref("units", unit)],
      });
      return [explanation, unit, course];
    });

  const accepted = [
    ...disciplines,
    ...additions,
    subjectTopic,
    baseConcept,
    concept,
    chapter,
    section,
    old,
    current,
    objective,
    prior,
    currentPrior,
    easy,
    oldExplanation,
    standard,
    expert,
    ko,
    ar,
    stale,
    definition,
    example,
    solution,
    alternative,
    summary,
    glossary,
    glossaryKo,
    reference,
    image,
    practice,
    mathematics,
    proof,
    rigorous,
    advanced,
    theory,
    application,
    module,
    experiment,
    motion,
    physical,
    language,
    languageKo,
    grammar,
    linguistics,
    historyNote,
    interpretation,
    interpretationSolution,
    events,
    humanities,
    jurisdiction,
    region,
    localUnit,
    regional,
    long,
    ...extendedExamples,
    ...extendedReferences,
    ...extendedConcepts,
    longUnit,
    added,
  ];
  const fixture: Registry = reviewed(
    [
      ...accepted,
      textbookJa,
      unitJa,
      ...(extraRecords?.(disciplines, accepted) ?? []),
    ],
    true,
  );
  fixture.locales.push("ar");
  fixture.records.push(
    { ...withdrawn, state: "WITHDRAWN" },
    record(
      "unit:unapproved",
      "unit",
      { summary: "UNAPPROVED_BODY_SHALL_NOT_RENDER" },
      { title: "Private fixture draft" },
    ),
  );
  fixture.tombstones.push({ ...target(withdrawn), on: day, reason: "rights" });
  fixture.replacements.push({
    from: target(withdrawn),
    to: target(current),
    on: day,
  });
  return {
    registry: fixture,
    release: reviewRelease,
    course: mathematics,
    unit: current,
    sourceLength: longBody.length,
  };
}

function courseData(level: number) {
  return {
    intro: "A synthetic textbook for renderer testing.",
    level,
    objectives: ["Explore the registered examples."],
    prerequisites: [],
    outline: [],
    aliases: [],
  };
}

export const testSignals = [
  {
    original: { id: "explanation:count-standard", revision: 2 },
    locale: "fr",
    state: "withdrawn",
  },
  {
    original: { id: "explanation:count-standard", revision: 2 },
    locale: "mi",
    state: "review-pending",
  },
] as const;
