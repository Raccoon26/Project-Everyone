import type { LabConfiguration } from "../../packages/content-schema/src/laboratory.ts";
import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import { addRevision, record, ref } from "./content-engine.ts";

const fixtures = [
  [
    "quadratic",
    "Quadratic graph",
    "Compare the vertex and curvature after changing a coefficient.",
  ],
  [
    "sample",
    "Relative frequency",
    "Compare a seeded sequence of binary outcomes with its input probability.",
  ],
  [
    "series",
    "Position observations",
    "Compare the slope of two position series sampled at equal time intervals.",
  ],
  [
    "evidence",
    "Atom representation",
    "Identify how schematic labels distinguish an atom diagram from a structural claim.",
  ],
  [
    "evidence",
    "Cell diagram comparison",
    "Compare the boundary and compartment labels of fictional cell diagrams.",
  ],
  [
    "series",
    "Weather observation table",
    "Compare a synthetic temperature sequence with a scaled series.",
  ],
  [
    "orbit",
    "Inclined circular orbit",
    "Compare how a circular orbit looks when the orbit plane and observer are rotated.",
  ],
  [
    "series",
    "Signal scaling",
    "Compare input and output data for an abstract signal diagram.",
  ],
  [
    "series",
    "Search comparison counts",
    "Compare how a recorded search cost changes across data sizes.",
  ],
  [
    "evidence",
    "Sentence arrangement",
    "Compare the roles of parts in two toy sentence arrangements.",
  ],
  [
    "evidence",
    "Sounds and categories",
    "Compare how a transcription key groups illustrative speech sounds.",
  ],
  [
    "evidence",
    "Archive chronology and claims",
    "Distinguish the order of statements and the evidence supporting a claim.",
  ],
  [
    "series",
    "Population observation series",
    "Compare two fictional census series and consider missing observations.",
  ],
  [
    "series",
    "Trade observation series",
    "Compare nominal values at three fictional market observations.",
  ],
  [
    "series",
    "Inventory observations",
    "Compare stock counts across fictional reporting periods.",
  ],
  [
    "evidence",
    "Fictional argument sources",
    "Compare assertions and supporting evidence in a fictional rule system.",
  ],
  [
    "evidence",
    "Abstract observation labels",
    "Distinguish observation labels from claims using fictional entries.",
  ],
  [
    "series",
    "리듬 간격 비교",
    "합성 리듬의 박 간격과 배율을 바꿔 관찰값을 비교합니다.",
  ],
  [
    "series",
    "Planning a daily schedule",
    "Compare time blocks from a fictional daily schedule.",
  ],
  [
    "evidence",
    "Work sequence observation",
    "Compare planning, execution and verification descriptions in an abstract task.",
  ],
  [
    "evidence",
    "Classroom observation comparison",
    "Distinguish observations from interpretations in fictional classroom notes.",
  ],
  [
    "evidence",
    "Practice rubric comparison",
    "Distinguish evidence, criteria and feedback in a fictional practice task.",
  ],
  [
    "evidence",
    "Classifying material traces",
    "Choose and compare descriptors in a synthetic classification system.",
  ],
] as const;

const control = (
  key: LabConfiguration["variables"][number]["key"],
  label: string,
  unit: string,
  minimum: number,
  maximum: number,
  minLevel = 0,
) => ({ key, label, unit, minimum, maximum, minLevel });

const evidence: Record<number, string[]> = {
  3: ["Center marker", "Outer markers", "Diagram key"],
  4: ["Boundary marker", "Inner compartment", "Scale mark"],
  9: ["Subject phrase", "Verb phrase", "Context phrase"],
  10: ["Sound group A", "Sound group B", "Transcription key"],
  11: ["Earlier account", "Later account", "Evidence note"],
  15: ["Fictional claim", "Fictional quotation", "Open question"],
  16: ["Observation A", "Observation B", "Unknown context"],
  19: ["Plan record", "Process record", "Review record"],
  20: ["Movement observed", "Interpretation offered", "Missing observation"],
  21: ["Work sample", "Criterion", "Feedback"],
  22: ["Shape", "Texture", "Unclassified feature"],
};

function setup(model: LabConfiguration["model"], index: number) {
  const axis = (label: string, unit = "1") => ({ label, unit });
  const settings = (
    variables: LabConfiguration["variables"],
    x: ReturnType<typeof axis>,
    y: ReturnType<typeof axis>,
    samples: number,
    expected: number,
    row: number,
    tolerance = 0,
  ): LabConfiguration => ({
    schemaVersion: 1,
    model,
    variables,
    axes: [x, y],
    samples,
    checks: [{ row, expected, tolerance }],
  });
  if (model === "quadratic")
    return {
      config: settings(
        [
          control("a", "Coefficient a", "1", -4, 4),
          control("b", "Coefficient b", "1", -8, 8, 4),
          control("c", "Coefficient c", "1", -8, 8, 4),
        ],
        axis("x"),
        axis("y"),
        65,
        16,
        0,
      ),
      parameters: { a: 1, b: 0, c: 0 },
    };
  if (model === "orbit")
    return {
      config: settings(
        [
          control("radius", "Radius", "relative", 0.5, 4),
          control("tilt", "Inclination", "°", 0, 90, 4),
        ],
        axis("X", "relative"),
        axis("Y", "relative"),
        65,
        1,
        16,
        1e-10,
      ),
      parameters: { radius: 2, tilt: 60 },
    };
  if (model === "sample")
    return {
      config: settings(
        [control("probability", "Probability", "1", 0, 1)],
        axis("Trials", "count"),
        axis("Relative frequency"),
        2048,
        0.5,
        2047,
        0.045,
      ),
      parameters: { probability: 0.5 },
    };
  if (model === "evidence") {
    const series = evidence[index]!.map((label, i) => ({
      x: i + 1,
      y: 0,
      label,
      detail:
        "Compare what this synthetic entry shows with what you can infer from it.",
    }));
    return {
      config: {
        ...settings(
          [control("focus", "Focus entry", "item", 1, 3)],
          axis("Entry", "item"),
          axis("Selected entry"),
          3,
          1,
          0,
        ),
        series,
      },
      parameters: { focus: 1 },
    };
  }
  const units: Record<number, [string, string, string, string, number[]]> = {
    2: ["Time", "s", "Position", "m", [0, 3, 8]],
    5: ["Time", "h", "Temperature change", "°C", [0, 2, 3]],
    7: ["Sample", "item", "Signal amplitude", "relative", [2, 5, 3]],
    8: ["Data size", "item", "Comparisons", "count", [2, 3, 5]],
    12: ["Observation", "item", "Population estimate", "count", [4, 6, 9]],
    13: ["Observation", "item", "Recorded value", "relative", [6, 3, 8]],
    14: ["Period", "item", "Units stored", "count", [8, 4, 7]],
    17: ["박", "순서", "간격", "s", [1, 2, 1]],
    18: ["Time block", "item", "Duration", "min", [10, 20, 30]],
  };
  const [x, xUnit, y, yUnit, observations] = units[index]!;
  const series = observations.map((value, i) => ({
    x: i + 1,
    y: value,
    label: `${x} ${i + 1}`,
  }));
  return {
    config: {
      ...settings(
        [
          control(
            "factor",
            index === 17 ? "배율" : "Scale factor",
            "1",
            0.5,
            2,
          ),
        ],
        axis(x, xUnit),
        axis(y, yUnit),
        3,
        observations[0]!,
        0,
      ),
      series,
    },
    parameters: { factor: 1 },
  };
}

export function labRecords(
  disciplines: ContentRecord[],
  available: ContentRecord[],
) {
  const framework = record("level-framework:lab-graph", "levelFramework", {
    code: "lab-graph",
    system: "common",
    levels: [3, 4, 5].map((level) => ({
      code: String(level),
      label: `LEVEL ${level}`,
    })),
  });
  const curriculum = record(
    "curriculum:lab-graph",
    "curriculum",
    { authority: "Synthetic laboratory review", year: 2026 },
    {
      title: "Synthetic graph laboratory sequence",
      links: [ref("framework", framework)],
    },
  );
  const modules = new Map<string, ContentRecord>();
  const runs = fixtures.flatMap(([model, title, objective], index) => {
    const { config, parameters } = setup(model, index);
    const locale = index === 17 ? "ko" : "en";
    let module = modules.get(model);
    if (!module) {
      module = record("experiment-module:" + model, "experimentModule", {
        moduleKey: model,
        contractVersion: 1,
        description: "Bounded synthetic laboratory model",
      });
      modules.set(model, module);
    }
    const key = [
      "quadratic",
      "frequency",
      "position",
      "atom",
      "cell",
      "weather",
      "orbit",
      "signal",
      "search-counts",
      "sentences",
      "sound",
      "archive",
      "population",
      "trade",
      "inventory",
      "argument",
      "observation",
      "rhythm",
      "schedule",
      "work",
      "classroom",
      "rubric",
      "classification",
    ][index]!;
    const configuration = record(
      "simulation-configuration:lab-" + key,
      "simulationConfiguration",
      { parameters, laboratory: config },
      { locale, links: [ref("module", module)] },
    );
    const mainLinks = [
      ref("module", module),
      ref("configuration", configuration),
    ];
    if (index === 0) mainLinks.push(ref("curriculum", curriculum));
    const unit =
      index === 0
        ? available.findLast((row) => row.id === "unit:counting")
        : undefined;
    if (unit) {
      for (const [role, id] of [
        ["course", "course:reader-math"],
        ["unit", unit.id],
        ["concept", "concept:counting"],
        ["question", "question:dev08-1"],
        ["example", "example:grid-walk"],
        ["solution", "answer-explanation:grid-walk"],
      ] as const) {
        const found = available.findLast((row) => row.id === id);
        if (found) mainLinks.push(ref(role, found));
      }
    }
    const levels =
      model === "quadratic"
        ? [3, 4, 5]
        : model === "orbit"
          ? [4, 6]
          : [index % 10];
    const korean = locale === "ko";
    const summary = korean
      ? "합성 관찰 자료이며 실제 측정값을 포함하지 않습니다."
      : "Synthetic illustrations only. Observations are limited to the variables and data shown.";
    const lesson = {
      profiles: levels.map((level) => ({
        level,
        guidance: objective,
        ...(model === "quadratic" && level >= 4
          ? { formula: "y = ax² + bx + c" }
          : {}),
        ...(level >= 5
          ? {
              detail:
                "Explain what an observation can support and describe an untested case.",
            }
          : {}),
      })),
      assumptions: korean
        ? "각 박의 값은 예시로 정한 값입니다."
        : model === "orbit"
          ? "The orbit is circular and uniform. Distances are relative."
          : "The model uses fixed assumptions and synthetic data.",
      limitations: summary,
      alternative: objective,
      steps: korean
        ? [
            "배율을 선택하고 결과를 예상합니다.",
            "값을 바꿔 두 결과를 비교합니다.",
          ]
        : [
            "Choose a condition and predict an observation.",
            "Run the model, change a condition and compare the observations.",
          ],
      explanation: korean
        ? "배율이 2이면 표의 각 간격이 두 배가 됩니다."
        : model === "evidence"
          ? "A selected entry marks a focus for comparison. It does not score an interpretation."
          : model === "orbit"
            ? "An inclined circle appears foreshortened from above. Rotate the view to compare shapes."
            : model === "quadratic"
              ? "The leading coefficient changes the direction and curvature. The constant changes the vertical intercept."
              : model === "sample"
                ? "The observed frequency varies across seeds and tends toward the input probability over many trials."
                : "The multiplier rescales the shown observations. Refer to the units and compare the two sets.",
    };
    const lab = record(
      "experiment:lab-" + key,
      "experiment",
      { objective, description: summary, laboratory: lesson },
      {
        title,
        locale,
        disciplines: [disciplines[index]!.id],
        links: mainLinks,
      },
    );
    if (!unit) return [configuration, lab];
    const second = addRevision(lab, {
      data: {
        ...lab.data,
        description:
          "Synthetic graph observation with revision-specific instructions.",
      },
    });
    unit.links.push(ref("experiment", second));
    return [configuration, lab, second];
  });
  return [framework, curriculum, ...modules.values(), ...runs];
}
