import type { ContentRecord } from "../../packages/content-schema/src/model.ts";
import { record, ref } from "./content-engine.ts";

const sampleTypes = [
  "Fractions, matrices and a triangle",
  "Distribution and measurement error",
  "Motion observations",
  "Chemical notation and schematic",
  "Cell diagram",
  "Terrain and climate",
  "Orbital schematic",
  "Circuit diagram",
  "Algorithm and flow diagram",
  "Ruby and a synthetic listening tone",
  "Transcription and language structure",
  "Archive timeline",
  "Population dataset illustration",
  "Supply and demand curves",
  "Ledger dataset illustration",
  "Synthetic policy dates",
  "Anatomical illustration placeholder",
  "Waveform and study image",
  "Personal budget example",
  "Technical drawing illustration",
  "Teaching model",
  "Media-based practice prompt",
  "Additional classification discipline",
];

const sampleText: Record<number, string> = {
  1: "Read the sample counts in order. Compare the scatter plot and binned counts against the source table.",
  2: String.raw`Illustrative relation \`math:\mathbf F=m\mathbf a\`. The axes represent observations from a fictional study.`.replaceAll(
    "\\`",
    "`",
  ),
  3: String.raw`A notation example is \`math:2\mathrm{H}_2+\mathrm{O}_2\rightarrow2\mathrm{H}_2\mathrm{O}\`. The connected shapes are a schematic, not a molecular measurement.`.replaceAll(
    "\\`",
    "`",
  ),
  4: "Use the marker to distinguish the labelled outline and interior of a simplified cell drawing.",
  5: "Compare the fictional terrain boundary and read the dates independently of current borders.",
  6: "The marker and line indicate a simplified orbital observation, without distance or time claims.",
  7: "A notation example is `math:V=IR`. Compare the diagram and the measured unit before interpreting observations.",
  10: "Compare /a/ and /i/ as symbol examples. The tone illustrates an audio control rather than speech.",
  11: "Separate the fictional archive observation from the later revision.",
  12: "Read the source table before generalizing about the sample population.",
  13: "Compare sample quantities at three different recorded positions. Demand and supply units would be recorded separately in an authored study.",
  14: "Read the table as an example of labeling ledger entries.",
  15: "The fictional effective dates do not state any current law or jurisdictional rule.",
  16: "Determine which part of the diagram is marked before interpreting an authored medical illustration.",
  17: "Compare the sample image and tone. The sound is a test oscillator, with no musical or attributed performance.",
  18: "Compare the units and counts before applying the example to a household budget.",
  19: "Use the drawing labels to identify the intended order of an illustrative procedure.",
  20: "Identify which diagram elements distinguish an observation from an interpretation.",
  21: "Use the media to describe the sample observation. This preview does not collect a response.",
  22: Array.from(
    { length: 18 },
    (_, index) =>
      `## Observation ${index + 1}\n\nCompare two entries in the fictional log. Distinguish chronology, units, and the shape legend before drawing a conclusion.`,
  ).join("\n\n"),
};

export function mediaRecords(
  disciplines: ContentRecord[],
  png: Record<string, unknown>,
  wav: Record<string, unknown>,
) {
  const img = record("image:dev06-grid", "image", {
    alt: "Three colored vertical bands in a generated test raster",
    format: "png",
    file: png,
    caption: "Synthetic study image",
    description:
      "The bands identify three test areas. The linked raster opens at its full resolution.",
  });
  const sound = record(
    "audio:dev06-tone",
    "audio",
    {
      title: "Synthetic listening tone",
      transcript: "[One second of synthesized steady tone. No spoken words.]",
      seconds: 1,
      file: wav,
    },
    { locale: "ja" },
  );
  const vector = {
    width: 320,
    height: 150,
    scaleNote: "Schematic coordinates. No real-world scale.",
    shapes: [
      {
        type: "polygon",
        points: [
          [20, 125],
          [145, 125],
          [145, 30],
        ],
        label: "Triangle with vertices on the schematic grid",
      },
      {
        type: "line",
        from: [145, 125],
        to: [295, 65],
        label: "Directed relation from the triangle to the observation marker",
      },
      {
        type: "circle",
        center: [282, 65],
        radius: 13,
        label: "Observation marker",
      },
    ],
  };
  const diagram = record("diagram:dev06-schematic", "diagram", {
    alt: "Triangle and observation marker",
    description:
      "A line connects the triangle to the circular observation marker.",
    drawing: vector,
  });
  const map = record(
    "map:dev06-regions",
    "map",
    {
      alt: "Two synthetic region boundaries drawn on a local grid",
      regionLabel: "Fictional regions (historical example)",
      asOf: "1900-01-01",
      coordinates: "Local diagram grid, no geographic projection",
      drawing: {
        ...vector,
        shapes: [
          {
            type: "polygon",
            points: [
              [25, 105],
              [49, 45],
              [110, 22],
              [161, 67],
              [134, 112],
              [100, 131],
            ],
            label: "West district, fictional 1900 boundary",
          },
          {
            type: "polygon",
            points: [
              [161, 67],
              [205, 35],
              [273, 58],
              [290, 108],
              [222, 121],
              [134, 112],
            ],
            label: "East district, fictional 1900 boundary",
          },
        ],
      },
    },
    { title: "Fictional district boundaries, 1900" },
  );
  const events = record("diagram:dev06-timeline", "diagram", {
    alt: "Two illustrative dates",
    description: "Fictional dates for chronological reading.",
    timeline: [
      { date: "1900-01-01", label: "Observation", description: "First entry" },
      { date: "1950-01-01", label: "Revision", description: "Second entry" },
    ],
  });
  const plots = ["line", "bar", "scatter", "histogram", "pie"].map((style) =>
    record("chart:dev06-" + style, "chart", {
      alt: "Illustrative values relative to three sample observation positions.",
      series: [
        { label: "Sample A", values: [1, 3, 2] },
        ...(style === "line" ? [{ label: "Sample B", values: [2, 2, 2] }] : []),
      ],
      plot: {
        style,
        x: { label: "Position", unit: "sample", scale: "linear" },
        y: { label: "Observation", unit: "count", scale: "linear" },
        series: [
          {
            label: "Sample A",
            unit: "count",
            points: [
              { x: 0, y: 1 },
              { x: 1, y: 3, ...(style === "line" ? { error: 1 } : {}) },
              { x: 2, y: 2 },
            ],
          },
          ...(style === "line"
            ? [
                {
                  label: "Sample B",
                  unit: "count",
                  points: [
                    { x: 0, y: 2 },
                    { x: 1, y: 2 },
                    { x: 2, y: 2 },
                  ],
                },
              ]
            : []),
        ],
      },
    }),
  );
  const shared = record(
    "media-reference:dev06-grid",
    "mediaReference",
    { usage: "Shared study raster" },
    { links: [ref("media", img)] },
  );
  const units = disciplines.map((discipline, index) => {
    const sample = sampleTypes[index] ?? "Additional field compatibility";
    const body =
      index === 0
        ? [
            String.raw`A sum \`math:\frac{1}{2} + \frac{1}{3}\`.`.replaceAll(
              "\\`",
              "`",
            ),
            "",
            "```math",
            String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix} \quad \int_{0}^{1} x^2\,dx`,
            "```",
          ].join("\n")
        : index === 9
          ? "Japanese `ruby:漢字|かんじ`; Mandarin `ruby:你|nǐ`; IPA /ni˨˩˦/."
          : index === 8
            ? "Read the code as text.\n\n```ts\nconst total = [1, 2, 3].length;\n```"
            : (sampleText[index] ??
              `Compare the illustrative media for ${sample.toLowerCase()}.`);
    const explanation = record(
      "explanation:dev06-" + (index + 1),
      "explanation",
      { body, format: "markdown" },
      { title: sample },
    );
    const assets = [shared, diagram, plots[index % plots.length]!];
    if ([5, 11, 15, 22].includes(index)) assets.push(map, events);
    if ([9, 10, 17, 21, 22].includes(index)) assets.push(sound);
    if (index === 0) assets.push(...plots.slice(1));
    const unit = record(
      "unit:dev06-" + (index + 1),
      "unit",
      { summary: "DEV06_SYNTHETIC · " + sample, level: index === 0 ? 8 : 4 },
      {
        title: sample,
        disciplines: [discipline.id],
        links: [
          ref("material", explanation),
          ...assets.map((asset) => ref("media", asset)),
        ],
      },
    );
    return { unit, explanation };
  });
  const beginner = record(
    "explanation:dev06-elementary",
    "explanation",
    {
      body: "Count the three colored bands. Two bands and one more band make `math:2+1=3`.",
      format: "markdown",
    },
    { title: "Counting three bands" },
  );
  const elementary = record(
    "unit:dev06-elementary",
    "unit",
    { summary: "Count objects in a synthetic picture.", level: 1 },
    {
      title: "Counting three bands",
      disciplines: [disciplines[0]!.id],
      links: [
        ref("material", beginner),
        ref("media", shared),
        ref("media", diagram),
      ],
    },
  );
  const course = record(
    "course:reader-media",
    "course",
    {
      intro: "DEV06_SYNTHETIC · Media rendering samples",
      level: 4,
      objectives: ["Review the displayed media and its alternatives."],
      prerequisites: [],
      outline: [],
      aliases: [],
    },
    {
      title: "Media rendering samples",
      links: [
        ref("subject", disciplines[0]!),
        ref("units", elementary),
        ...units.map(({ unit }) => ref("units", unit)),
      ],
    },
  );
  return [
    img,
    sound,
    diagram,
    map,
    events,
    ...plots,
    shared,
    course,
    elementary,
    beginner,
    ...units.flatMap(({ unit, explanation }) => [unit, explanation]),
  ];
}
