import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import type { QuestionType } from "../../packages/content-schema/src/questions.ts";
import { record, ref } from "./content-engine.ts";
import { mediaRecords } from "./media.ts";

type Example = [
  title: string,
  prompt: string,
  type: QuestionType,
  level: number,
];
const examples: Example[] = [
  [
    "Two fractions",
    "Compare `math:\\frac{1}{2}` and `math:\\frac{1}{3}`. Select the larger fraction.",
    "choice",
    1,
  ],
  [
    "Reading a distribution",
    "Which properties describe the shown synthetic sample? Select all that apply.",
    "multiple",
    5,
  ],
  [
    "Constant speed",
    "A cart moves 24 metres in 6 seconds at constant speed. Enter its speed in metres per second.",
    "numeric",
    3,
  ],
  [
    "Reading a formula",
    "How many oxygen atoms are represented by two molecules of CO₂?",
    "numeric",
    4,
  ],
  [
    "Grouping cellular structures",
    "Assign each item to the appropriate category in this simplified exercise.",
    "classify",
    4,
  ],
  [
    "Fictional river districts",
    "Does the diagram show two distinctly labelled regions? Use the figure or its text description.",
    "boolean",
    3,
  ],
  [
    "Interpreting an orbit",
    "Describe the difference between a schematic orbit and an orbital measurement.",
    "text",
    5,
  ],
  [
    "Circuit records",
    "Complete the two missing values from a fixture circuit log. Readings were 2 A and 3 A in order.",
    "table",
    6,
  ],
  [
    "Counting loop iterations",
    "Read the code as text and state how many times the loop body runs.\n\n```js\nfor (const entry of [2, 4, 6]) { console.log(entry); }\n```",
    "text",
    4,
  ],
  [
    "Listening to a tone",
    "Listen to the generated tone or use the transcript. Describe the sound in a short sentence.",
    "text",
    2,
  ],
  [
    "IPA transcription",
    "Enter the short IPA symbol for the vowel represented by /a/ in this prompt.",
    "blank",
    6,
  ],
  [
    "Archive chronology",
    "Arrange the three fictional archive events in chronological order. In the archive, a collection precedes review and publication.",
    "order",
    4,
  ],
  [
    "Population tables",
    "Match each demographic measure with the kind of quantity it describes.",
    "match",
    5,
  ],
  [
    "Demand and supply",
    "Give the algebraic expression for supply price when the model states that the price is twice q.",
    "symbolic",
    6,
  ],
  [
    "Preparing a ledger",
    "Describe how you would investigate a mismatch between two synthetic ledger entries.",
    "practical",
    7,
  ],
  [
    "Fictional charter interpretation",
    "Explain why a historical effective date matters when reading this invented charter. The charter has no legal effect.",
    "text",
    8,
  ],
  [
    "Reading anatomical labels",
    "Explain how a scale or orientation label helps interpret an educational illustration. The figure is a geometric placeholder.",
    "text",
    7,
  ],
  [
    "Comparing a raster composition",
    "Use the sample image or its accessible description. Describe how the vertical bands divide the space.",
    "text",
    5,
  ],
  [
    "A household budget",
    "A fictional budget assigns 6 units to food and 4 units to transport. Enter their total.",
    "numeric",
    2,
  ],
  [
    "Workshop procedure",
    "Arrange the fixture workshop steps. Inspect the device before carrying out the task, then record the result.",
    "order",
    6,
  ],
  [
    "Learning evidence",
    "Choose the observations that can be supported by the scenario. The learner groups objects and explains the groups.",
    "multiple",
    7,
  ],
  [
    "Reading a sample prompt",
    "The task asks for two values arranged in the first row of a matrix. Fill the cells for 4 and 7 in that order.",
    "matrix",
    8,
  ],
  [
    "Classification research",
    "Give a short proof that two disjoint sets cannot share an element.",
    "proof",
    9,
  ],
];

const rules = [
  ["fraction-sum", 0, 1, "numeric", { maxDenominator: 10 }],
  ["linear-equation", 0, 4, "numeric", { maximum: 12 }],
  ["sample-median", 1, 5, "numeric", { maximum: 30 }],
  ["constant-speed", 2, 4, "numeric", { speedLimit: 15 }],
  ["molecular-ratio", 3, 4, "numeric", { maximum: 8 }],
  ["contextual-vocabulary", 9, 3, "choice", { first: 0 }],
  ["filter-count", 8, 4, "numeric", { size: 6 }],
  ["linear-equilibrium", 13, 6, "numeric", { limit: 12 }],
] as const;
const option = (id: string, text: string) => ({ id, text });

export function questionRecords(
  disciplines: ContentRecord[],
  png: Record<string, unknown>,
  wav: Record<string, unknown>,
) {
  const visual = mediaRecords(disciplines, png, wav).filter(({ kind }) =>
    ["image", "audio", "chart", "diagram", "map", "mediaReference"].includes(
      kind,
    ),
  );
  const byId = (id: string): ContentRecord =>
    visual.find((item) => item.id === id)!;
  const framework = record("level-framework:dev07-regional", "levelFramework", {
    code: "fictional",
    system: "grade",
    levels: [{ code: "sample", label: "Review sample" }],
  });
  const regional = record(
    "curriculum:dev07-regional",
    "curriculum",
    {
      authority: "Fictional review fixture",
      year: 2026,
    },
    {
      title: "Fictional JP curriculum (2026)",
      scope: { kind: "country", country: "JP" },
      links: [ref("framework", framework)],
    },
  );
  const exam = record(
    "exam-framework:dev07-regional",
    "examFramework",
    {
      authority: "Fictional review fixture",
      code: "sample-2026",
    },
    {
      title: "Fictional review exam",
      scope: { kind: "country", country: "JP" },
      links: [ref("levelFramework", framework)],
    },
  );
  const common = record(
    "question-stimulus:dev07-archive",
    "questionStimulus",
    {
      body: "A fictional archive collected photographs in 1900. It reviewed them in 1950 and published them in 1951.",
    },
    {
      title: "Archive passage",
      links: [ref("media", byId("diagram:dev06-timeline"))],
    },
  );
  const answerOnly = record(
    "media-reference:dev07-answer-only",
    "mediaReference",
    {
      usage: "DEV07_ANSWER_ONLY_MEDIA",
      placement: "solution",
    },
    { links: [ref("media", byId("diagram:dev06-schematic"))] },
  );
  const hint = record("hint:dev07-private", "hint", {
    clue: "DEV07_PRIVATE_HINT",
    order: 1,
  });
  const solution = record(
    "answer-explanation:dev07-private",
    "answerExplanation",
    {
      body: "DEV07_PRIVATE_SOLUTION",
    },
  );
  const levels = ["introductory", "standard", "advanced"] as const;
  const created = examples.flatMap(([title, prompt, type, level], index) => {
    const number = index + 1;
    let choices;
    let fields;
    let categories;
    let selected;
    if (index === 0) {
      choices = [option("half", "One half"), option("third", "One third")];
      selected = ["half"];
    }
    if (type === "multiple") {
      choices =
        index === 1
          ? [
              option("sample", "Three positions are recorded"),
              option("source", "The source is an illustrative sample"),
              option("population", "It establishes a population claim"),
            ]
          : [
              option("groups", "The learner grouped objects"),
              option("explained", "The learner explained the groups"),
              option("mastered", "The learner mastered every concept"),
            ];
      selected = choices.slice(0, 2).map(({ id }) => id);
    }
    if (type === "boolean") {
      choices = [option("true", "True"), option("false", "False")];
      selected = ["true"];
    }
    if (type === "order") {
      choices =
        index === 11
          ? [
              option("collect", "Collect"),
              option("review", "Review"),
              option("publish", "Publish"),
            ]
          : [
              option("inspect", "Inspect"),
              option("perform", "Perform"),
              option("record", "Record"),
            ];
      selected = choices.map(({ id }) => id);
    }
    if (["classify", "match"].includes(type)) {
      fields =
        index === 4
          ? [option("nucleus", "Nucleus"), option("cytosol", "Cytosol")]
          : [
              option("population", "Population count"),
              option("density", "Population density"),
            ];
      categories =
        index === 4
          ? [option("structure", "Structure"), option("fluid", "Fluid")]
          : [
              option("people", "People"),
              option("per-area", "People per unit area"),
            ];
    }
    if (["matrix", "table", "blank"].includes(type))
      fields =
        type === "blank"
          ? [option("vowel", "Vowel")]
          : [option("first", "First cell"), option("second", "Second cell")];
    const exact = { id: "unit:counting", revision: 2 };
    const expected = [
      "1/2",
      "Three positions and an illustrative source.",
      "4",
      "4",
      "Nucleus: structure. Cytosol: fluid.",
      "true",
      "A schematic does not establish measured positions.",
      "2 then 3",
      "3",
      "A steady tone.",
      "a",
      "Collect, review, publish.",
      "Count: people. Density: people per area.",
      "2q",
      "Trace both records to the original entries.",
      "Interpretation is tied to the historical date.",
      "It identifies orientation and prevents an inaccurate comparison.",
      "They divide the width into thirds.",
      "10",
      "Inspect, perform, record.",
      "Grouping and explanation only.",
      "4 then 7",
      "Their intersection is empty by definition.",
    ][index]!;
    const answer = record(
      "answer:dev07-" + number,
      "answer",
      { response: expected, ...(selected ? { choices: selected } : {}) },
      { links: index === 0 ? [ref("explanation", solution)] : [] },
    );
    const discipline = disciplines[index]!;
    const topic = record(
      "topic:dev07-" + number,
      "topic",
      { intro: "Synthetic practice topic." },
      { title: title + " topic", links: [ref("subject", discipline)] },
    );
    const unit = record(
      "unit:dev07-question-" + number,
      "unit",
      { summary: "Synthetic practice unit." },
      { title: title + " unit" },
    );
    const course = record(
      "course:dev07-question-" + number,
      "course",
      {
        intro: "Synthetic review course.",
        level,
        objectives: [],
        prerequisites: [],
        outline: [],
        aliases: [],
      },
      {
        title: title + " course",
        links: [
          ref("subject", discipline),
          ref("topic", topic),
          ref("units", unit),
        ],
      },
    );
    const dated = {
      asOf: "2026-05-01",
      effectiveOn: "2026-01-01",
      endsBefore: "2027-01-01",
      reviewedOn: "2026-01-01",
      reviewBy: "2027-01-01",
    };
    const media: Record<number, string> = {
      1: "chart:dev06-scatter",
      5: "map:dev06-regions",
      6: "diagram:dev06-schematic",
      9: "audio:dev06-tone",
      16: "diagram:dev06-schematic",
      17: "media-reference:dev06-grid",
    };
    const item = record(
      "question:dev07-" + number,
      "question",
      {
        prompt,
        type,
        format: "markdown",
        practice: {
          level,
          difficulty: levels[index % levels.length],
          minutes: 3,
          choices,
          fields,
          categories,
          ...(index === 2 ? { unitLabel: "m/s" } : {}),
          ...([15, 16].includes(index) ? { validity: dated } : {}),
          ...(index === 11 ? { part: "first" } : {}),
        },
      },
      {
        title,
        disciplines: [discipline.id],
        ...(index === 9 ? { targetLocale: "ja", supportLocale: "en" } : {}),
        ...(index === 15
          ? {
              scope: {
                kind: "subdivision",
                country: "JP",
                subdivision: "JP-13",
              },
            }
          : {}),
        links: [
          ref("answer", answer),
          ref("topic", topic),
          ref("course", course),
          ref("unit", unit),
          ...(index === 0
            ? [ref("unit", exact), ref("hint", hint), ref("media", answerOnly)]
            : []),
          ...(index === 11 ? [ref("stimulus", common)] : []),
          ...(index === 15
            ? [ref("curriculum", regional), ref("exam", exam)]
            : []),
          ...(media[index] ? [ref("media", byId(media[index]!))] : []),
        ],
      },
    );
    unit.links.push(ref("question", item));
    return [answer, topic, unit, course, item];
  });
  const related = record(
    "question:dev07-archive-second",
    "question",
    {
      type: "text",
      prompt: "Give the year in which the archive reviewed the photographs.",
      practice: { level: 4, difficulty: "standard", part: "second" },
    },
    {
      title: "Archive reading",
      disciplines: [disciplines[11]!.id],
      links: [
        ref("stimulus", common),
        ref("answer", { id: "answer:dev07-archive-second", revision: 1 }),
      ],
    },
  );
  const secondAnswer = record("answer:dev07-archive-second", "answer", {
    response: "1950",
  });
  const translate = record(
    "translation:dev07-fractions-ko",
    "translation",
    {
      translatedTitle: "두 분수 비교",
      body: "`math:\\frac{1}{2}`와 `math:\\frac{1}{3}` 중 더 큰 분수를 고르세요.",
      format: "markdown",
      terminology: ["분수"],
      questionChoices: [option("half", "2분의 1"), option("third", "3분의 1")],
    },
    {
      title: "두 분수 비교",
      locale: "ko",
      links: [ref("original", { id: "question:dev07-1", revision: 1 })],
    },
  );
  const generators = rules.map(([module, index, level, type, parameters]) =>
    record(
      "question-generator:" + module,
      "questionGenerator",
      { module, version: 1, level, type, difficulty: "standard", parameters },
      {
        title: module.replaceAll("-", " "),
        disciplines: [disciplines[index]!.id],
        links: [
          ref("unit", {
            id: "unit:dev07-question-" + (index + 1),
            revision: 1,
          }),
          ref("course", {
            id: "course:dev07-question-" + (index + 1),
            revision: 1,
          }),
          ref("topic", { id: "topic:dev07-" + (index + 1), revision: 1 }),
          ...(index === 0
            ? [ref("unit", { id: "unit:counting", revision: 2 })]
            : []),
        ],
      },
    ),
  );
  const restricted = record(
    "question:dev07-restricted",
    "question",
    {
      prompt: "DEV07_RESTRICTED_BODY",
      type: "text",
      practice: { level: 9, difficulty: "advanced", mode: "restricted" },
    },
    { links: [ref("answer", secondAnswer)] },
  );
  const preschool = record(
    "question:dev07-preschool",
    "question",
    {
      prompt:
        "Point out the group with one item. Choose the word for that number.",
      type: "choice",
      practice: {
        level: 0,
        difficulty: "introductory",
        choices: [option("one", "One"), option("two", "Two")],
      },
    },
    {
      title: "Count one object",
      disciplines: [disciplines[0]!.id],
      links: [ref("answer", { id: "answer:dev07-preschool", revision: 1 })],
    },
  );
  const early = record("answer:dev07-preschool", "answer", {
    response: "One",
    choices: ["one"],
  });
  return [
    ...visual,
    framework,
    regional,
    exam,
    common,
    answerOnly,
    hint,
    solution,
    ...created,
    related,
    secondAnswer,
    translate,
    ...generators,
    restricted,
    preschool,
    early,
  ];
}
