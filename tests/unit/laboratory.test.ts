import { describe, expect, it } from "vitest";
import { labConfiguration } from "../../packages/content-schema/src/laboratory.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import { projectLabs } from "../../packages/learning-engine/src/lab-catalog.ts";
import {
  initialSeed,
  labPath,
  runLab,
} from "../../packages/learning-engine/src/lab.ts";
import { progressPath } from "../../packages/progress-engine/src/progress.ts";
import { labRecords } from "../fixtures/laboratory.ts";
import { textbookFixture } from "../fixtures/learning.ts";

const fixture = textbookFixture(labRecords);
const selected = publication(
  validateRegistry(fixture.registry),
  fixture.release,
);
const catalogue = projectLabs(selected.records);
const model = (kind: string) =>
  catalogue.find((entry) => entry.config.model === kind)!;
const signal = () => new AbortController().signal;

describe("laboratory", () => {
  it("validates cover for 22 disciplines and a new field, profiles and exact revisions", () => {
    expect(new Set(catalogue.flatMap(({ row }) => row.disciplines)).size).toBe(
      23,
    );
    expect(new Set(catalogue.map(({ row }) => row.id)).size).toBe(23);
    expect(catalogue).toHaveLength(24);
    expect(new Set(catalogue.map(({ row }) => row.locale))).toEqual(
      new Set(["en", "ko"]),
    );
    expect(
      new Set(
        catalogue.flatMap(({ lesson }) =>
          lesson.profiles.map(({ level }) => level),
        ),
      ).size,
    ).toBe(10);
    const square = catalogue.find(
      ({ row }) => row.id.endsWith("quadratic") && row.revision === 2,
    )!;
    expect(square.baseline[0]!.y).toBe(16);
    expect(square.baseline[32]!.y).toBe(0);
    expect(progressPath(square.row)).toBe(labPath(square.row));
  });

  it("verifies orbit radius, seeded frequency, series scaling and observation selection", async () => {
    const orbit = model("orbit");
    expect(
      orbit.baseline.every(
        ({ x, y, z }) => Math.abs(Math.hypot(x, y, z!) - 2) < 1e-10,
      ),
    ).toBe(true);
    const sample = model("sample");
    const altered = {
      ...sample.defaults,
      probability: { value: 0, unit: "1" },
    };
    expect(
      (await runLab(sample.config, altered, 0, { signal: signal() })).rows.at(
        -1,
      )?.y,
    ).toBe(0);
    const repeated = await runLab(sample.config, sample.defaults, initialSeed, {
      signal: signal(),
    });
    expect(repeated.rows).toEqual(sample.baseline);
    expect(repeated.rows.at(-1)?.y).toBeCloseTo(0.5, 1);
    const series = model("series");
    const scaled = await runLab(
      series.config,
      { factor: { value: 2, unit: "1" } },
      initialSeed,
      { signal: signal() },
    );
    expect(scaled.rows.map(({ y }) => y)).toEqual(
      series.baseline.map(({ y }) => y * 2),
    );
    const evidence = model("evidence");
    const chosen = await runLab(
      evidence.config,
      { focus: { value: 3, unit: "item" } },
      initialSeed,
      { signal: signal() },
    );
    expect(chosen.rows.map(({ y }) => y)).toEqual([0, 0, 1]);
  });

  it("rejects unsupported code, ranges, units, seeds and sample limits", async () => {
    const sample = model("sample");
    for (const bad of [
      { code: "x()" },
      { samples: 2049 },
      { model: "script" },
      { schemaVersion: 2 },
    ])
      expect(
        labConfiguration.safeParse({ ...sample.config, ...bad }).success,
      ).toBe(false);
    await expect(
      runLab(sample.config, { probability: { value: 1.01, unit: "1" } }, 0, {
        signal: signal(),
      }),
    ).rejects.toThrow("Invalid value");
    await expect(
      runLab(sample.config, { probability: { value: 0.5, unit: "%" } }, 0, {
        signal: signal(),
      }),
    ).rejects.toThrow("unit");
    await expect(
      runLab(sample.config, sample.defaults, -1, { signal: signal() }),
    ).rejects.toThrow("seed");
    await expect(
      runLab({ ...sample.config, samples: 5000 }, sample.defaults, 0, {
        signal: signal(),
      }),
    ).rejects.toThrow("budget");
  });

  it("stops before publishing partial results and pauses at a bounded checkpoint", async () => {
    const sample = model("sample");
    const ctl = new AbortController();
    let reached = 0;
    await expect(
      runLab(sample.config, sample.defaults, initialSeed, {
        signal: ctl.signal,
        checkpoint: (done) => {
          reached++;
          if (done >= 32) ctl.abort();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(reached).toBe(2);
  });

  it("rejects a missing linked revision and keeps synthetic studies out of the public candidate", () => {
    const rows = selected.records.filter(
      (entry) => entry.id !== "simulation-configuration:lab-orbit",
    );
    expect(() => projectLabs(rows)).toThrow(
      "Missing exact laboratory module or configuration",
    );
    expect(
      publication(
        validateRegistry(fixture.registry),
        { ...fixture.release, channel: "public" },
        () => true,
      ).records,
    ).toHaveLength(0);
  });
});
