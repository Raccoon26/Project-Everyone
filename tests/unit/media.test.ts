import { afterEach, describe, expect, it } from "vitest";
import { link, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  chart,
  drawing,
  mediaFilename,
  rasterFile,
  timeline,
} from "../../packages/content-schema/src/media.ts";
import {
  stageRelease,
  verifySnapshot,
} from "../../packages/content-schema/src/snapshot.ts";
import { publication } from "../../packages/content-schema/src/publication.ts";
import { validateRegistry } from "../../packages/content-schema/src/validation.ts";
import {
  hasInvalidFormula,
  renderBlocks,
} from "../../packages/learning-engine/src/blocks.ts";
import { typesetFormula } from "../../packages/learning-engine/src/math.ts";
import { checkMediaFile, mediaDigest } from "../../tools/media-files.ts";
import { testRaster, testTone } from "../fixtures/media-bytes.ts";
import { record, reviewed } from "../fixtures/content-engine.ts";

const directories: string[] = [];
async function directory() {
  const created = await mkdtemp(join(tmpdir(), "media-test-"));
  directories.push(created);
  return created;
}
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe("media security and display contracts", () => {
  it("renders bounded mathematics as MathML and retains the source blocks", () => {
    for (const formula of [
      String.raw`\frac{1}{2}+\sqrt{4}\leq 3`,
      String.raw`\begin{pmatrix}1 & 2\\3 & 4\end{pmatrix}`,
      String.raw`\iiint_V \frac{\partial f}{\partial x}\,dV`,
      String.raw`\sum_{k=0}^{n} \binom nk p^k(1-p)^{n-k}`,
      String.raw`2\mathrm{H}_2+\mathrm{O}_2\to 2\mathrm{H}_2\mathrm{O}`,
      String.raw`\mathbf F=m\mathbf a,\quad T^i_{jk}\in\mathbb{R}`,
    ])
      expect(typesetFormula(formula, true)).toContain("<math");
    expect(
      renderBlocks(
        "Inline `math:x+1` and `ruby:漢字|かんじ`.",
        "markdown",
        "media",
      ).blocks,
    ).toMatchObject([
      {
        type: "element",
        nodes: [
          { type: "text" },
          { type: "formula", value: "x+1", inline: true },
          { type: "text" },
          { type: "ruby", base: "漢字", reading: "かんじ" },
          { type: "text" },
        ],
      },
    ]);
    for (const invalid of [
      String.raw`\notACommand{x}`,
      String.raw`\href{https://example.invalid}{x}`,
      String.raw`\htmlClass{note}{x}`,
      String.raw`\gdef\x{\x}\x`,
      "x".repeat(4097),
      "{".repeat(25) + "x" + "}".repeat(25),
    ])
      expect(typesetFormula(invalid, true)).toBeUndefined();
    expect(hasInvalidFormula("Broken `math:\\frac{1`")).toBe(true);
  });

  it("rejects missing axes, log values, inconsistent units and oversized series", () => {
    const axis = { label: "Observation", unit: "m", scale: "log" };
    const base = {
      style: "line",
      x: axis,
      y: axis,
      series: [{ label: "A", unit: "m", points: [{ x: 1, y: 2 }] }],
    };
    expect(chart.safeParse(base).success).toBe(true);
    expect(chart.safeParse({ ...base, x: null }).success).toBe(false);
    for (const value of [0, -1, Infinity, NaN])
      expect(
        chart.safeParse({
          ...base,
          series: [{ ...base.series[0], points: [{ x: 1, y: value }] }],
        }).success,
      ).toBe(false);
    expect(
      chart.safeParse({ ...base, series: [{ ...base.series[0], unit: "s" }] })
        .success,
    ).toBe(false);
    expect(
      chart.safeParse({
        ...base,
        series: [
          { ...base.series[0], points: Array(501).fill({ x: 1, y: 1 }) },
        ],
      }).success,
    ).toBe(false);
    expect(
      drawing.safeParse({
        width: 20,
        height: 20,
        scaleNote: "Sketch",
        shapes: [
          { type: "circle", center: [20, 20], radius: 8, label: "Outside" },
        ],
      }).success,
    ).toBe(false);
    expect(
      timeline.safeParse([
        { date: "1900-02-30", label: "Impossible", description: "Date" },
      ]).success,
    ).toBe(false);
  });

  it("checks raster digest, actual bytes, dimensions and source paths", async () => {
    const root = await directory();
    const { file, bytes } = await testRaster();
    const input = { kind: "image", data: { format: "png", file } } as const;
    const name = mediaFilename(file);
    const path = join(root, name);
    await writeFile(path, bytes);
    await expect(checkMediaFile(root, input)).resolves.toMatchObject({ name });
    await expect(
      checkMediaFile(root, { ...input, data: { format: "jpeg", file } }),
    ).rejects.toThrow("Raster");
    expect(
      rasterFile.safeParse({ ...file, width: 8192, height: 8192 }).success,
    ).toBe(false);
    const changed = Buffer.from(bytes);
    changed[0] = 0;
    await writeFile(path, changed);
    await expect(checkMediaFile(root, input)).rejects.toThrow("integrity");
    const corrupted = { ...file, sha256: mediaDigest(changed) };
    await writeFile(join(root, mediaFilename(corrupted)), changed);
    await expect(
      checkMediaFile(root, {
        ...input,
        data: { ...input.data, file: corrupted },
      }),
    ).rejects.toThrow();
    await expect(
      checkMediaFile(root, {
        ...input,
        data: { ...input.data, file: { ...file, sha256: "../../broken" } },
      }),
    ).rejects.toThrow();
  });

  it("refuses linked media and linked source directories without elevation", async () => {
    const root = await directory();
    const outside = await directory();
    const { file, bytes } = await testRaster();
    const input = { kind: "image", data: { format: "png", file } } as const;
    const name = mediaFilename(file);
    await writeFile(join(outside, name), bytes);
    await link(join(outside, name), join(root, name));
    await expect(checkMediaFile(root, input)).rejects.toThrow(
      "Invalid media file size or type",
    );
    await rm(join(root, name));
    const redirected = join(root, "redirected-source");
    await symlink(
      outside,
      redirected,
      process.platform === "win32" ? "junction" : "dir",
    );
    await expect(checkMediaFile(redirected, input)).rejects.toThrow(
      "real directory",
    );
  });

  it("refuses a file symlink even when its destination has the correct bytes", async (context) => {
    const root = await directory();
    const outside = await directory();
    const { file, bytes } = await testRaster();
    const name = mediaFilename(file);
    await writeFile(join(outside, name), bytes);
    try {
      await symlink(join(outside, name), join(root, name), "file");
    } catch (error) {
      if (
        process.platform === "win32" &&
        error instanceof Error &&
        "code" in error &&
        (error.code === "EPERM" || error.code === "EACCES")
      ) {
        context.skip(
          "This Windows process cannot create file symlinks; real links are required on Linux.",
        );
        return;
      }
      throw error;
    }
    await expect(
      checkMediaFile(root, { kind: "image", data: { format: "png", file } }),
    ).rejects.toThrow("Invalid media file size or type");
  });

  it("validates PCM and transcript and verifies immutable, deduplicated snapshot assets", async () => {
    const root = await directory();
    const { file, bytes } = testTone();
    const input = record("audio:example", "audio", {
      file,
      title: "Tone",
      seconds: 1,
      transcript: "[Tone]",
    });
    const name = mediaFilename(file);
    await writeFile(join(root, name), bytes);
    await expect(checkMediaFile(root, input)).resolves.toMatchObject({ name });
    await expect(
      checkMediaFile(root, { ...input, data: { ...input.data, seconds: 2 } }),
    ).rejects.toThrow("duration");
    await expect(
      checkMediaFile(root, {
        ...input,
        data: { ...input.data, transcript: "" },
      }),
    ).rejects.toThrow("transcript");
    const other = { ...input, id: "audio:other", locale: "ja" };
    const registry = validateRegistry(reviewed([input, other]));
    const release = { channel: "test", id: "media-proof", asOf: "2026-02-01" };
    await expect(stageRelease(root, registry, release)).rejects.toThrow(
      "Missing verified media",
    );
    const staged = await stageRelease(root, registry, release, {
      readMedia: async (item) => (await checkMediaFile(root, item)).bytes,
    });
    expect(staged.manifest.media).toEqual([file]);
    await verifySnapshot(staged.path);
    await writeFile(join(staged.path, "media", name), "incorrect");
    await expect(verifySnapshot(staged.path)).rejects.toThrow(
      "Invalid media file",
    );
  });

  it("does not allow a malformed required formula in an authorized public selection", () => {
    const content = record(
      "explanation:bad-formula",
      "explanation",
      { body: "Invalid `math:\\notACommand{x}`", format: "markdown" },
      { origin: "authored" },
    );
    const registry = validateRegistry(reviewed([content]));
    const request = {
      channel: "public",
      id: "invalid-formula",
      asOf: "2026-02-01",
    };
    expect(() => publication(registry, request, () => true)).toThrow(
      /INVALID_FORMULA/,
    );
  });
});
