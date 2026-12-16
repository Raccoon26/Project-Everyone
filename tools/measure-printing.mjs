import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createReviewServer } from "./design-review-server.mjs";

const root = fileURLToPath(
  new URL("../apps/web/dist-grading-review", import.meta.url),
);
const output =
  process.env.PE_PDF_OUTPUT ??
  fileURLToPath(new URL("../.git/printing-evidence/", import.meta.url));
const reopener = process.env.PE_PDFTOTEXT ?? "pdftotext";
const pdfinfo = process.env.PE_PDFINFO ?? "pdfinfo";
await mkdir(output, { recursive: true });
const server = createReviewServer(root);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");
  let external = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) external++;
  });
  const results = [];
  async function make(name, expected, count = 0) {
    await page.locator("[data-print-document]").waitFor();
    if (count)
      await page.locator("[data-print-document]").evaluate(
        (article, { count, name }) => {
          const original = article.querySelector(
            ".print-chapter,.print-question",
          );
          if (!original) throw new Error("No print content to measure");
          for (let i = 1; i <= count; i++) {
            const copy = original.cloneNode(true);
            copy.removeAttribute("id");
            const heading = document.createElement("h3");
            heading.textContent = `${name.toUpperCase().replace("-", "")}S${String(i).padStart(3, "0")}`;
            const end = document.createElement("p");
            end.textContent = `${name.toUpperCase().replace("-", "")}E${String(i).padStart(3, "0")}`;
            copy.prepend(heading);
            copy.append(end);
            article.append(copy);
          }
        },
        { count, name },
      );
    await page.locator("[data-print-document]").evaluate(async (node) => {
      await document.fonts.ready;
      await Promise.all(
        [...node.querySelectorAll("img")].map((image) => image.decode()),
      );
    });
    const file = join(output, name + ".pdf");
    const start = performance.now();
    await page.pdf({
      path: file,
      preferCSSPageSize: true,
      tagged: true,
      printBackground: false,
    });
    const milliseconds = performance.now() - start;
    const info = execFileSync(pdfinfo, [file], { encoding: "utf8" });
    const text = execFileSync(reopener, [file, "-"], { encoding: "utf8" });
    const compact = text.replace(/\s+/gu, "");
    for (const phrase of expected)
      assert(
        compact.includes(phrase.replace(/\s+/gu, "")),
        `Missing PDF text: ${phrase}`,
      );
    if (name.includes("exam"))
      assert(!/DEV07_(?:PRIVATE|RESTRICTED|ANSWER_ONLY)/u.test(text));
    const pageCount = Number(/^Pages:\s+(\d+)/mu.exec(info)?.[1]);
    assert(pageCount > 0);
    assert(compact.includes(`1/${pageCount}`), "Page footer missing");
    for (let i = 1; i <= count; i++)
      for (const edge of ["S", "E"])
        assert(
          compact.includes(
            `${name.toUpperCase().replace("-", "")}${edge}${String(i).padStart(3, "0")}`,
          ),
          `Missing ${edge} marker ${i}`,
        );
    const memory = (await cdp.send("Performance.getMetrics")).metrics.find(
      (item) => item.name === "JSHeapUsedSize",
    )?.value;
    results.push({
      name,
      pages: pageCount,
      pageSize: /^Page size:\s+(.+)$/mu.exec(info)?.[1],
      bytes: (await stat(file)).size,
      milliseconds: Math.round(milliseconds * 10) / 10,
      jsHeapBytes: memory,
      verifiedMarkers: count * 2,
    });
  }
  await page.goto(origin + "/en/teachers/print/");
  await page.locator("[name=discipline]").selectOption("discipline:01");
  for (const unit of [
    "unit:print-language-ko@1",
    "unit:print-language-ja@1",
    "unit:print-language-en@1",
    "unit:counting@2",
  ]) {
    await page.locator("[name=unit]").fill(unit);
    await page.getByRole("button", { name: "Load materials" }).click();
    await page
      .locator("[data-print-matches]")
      .getByRole("button", { name: /^Add/u })
      .first()
      .click();
  }
  await page.getByRole("button", { name: "Preview document" }).click();
  const sample = [
    "피자 한 판을 똑같이 네 조각",
    "表を使って変化を読み取ろう",
    "Reading a change in context",
    "unit:counting@2",
  ];
  await make("textbook", sample);
  await make("scale-book", sample, 120);
  await page.goto(origin + "/en/teachers/print/?mode=exam");
  await page.locator("[data-print-matches] li").first().waitFor();
  await page.locator("[name=count]").fill("20");
  await page.locator("[name=paper]").selectOption("letter");
  await page.getByRole("button", { name: /Select by seed/u }).click();
  await page.getByRole("button", { name: "Preview document" }).click();
  await make("student-exam", ["Student examination", "Total points 20"]);
  await make("scale-exam", ["Student examination", "Total points 20"], 160);
  await page
    .getByRole("button", { name: "Preview practice answer key" })
    .click();
  await make("practice-answer", ["Practice answer key", "Total points 20"]);
  console.log(
    JSON.stringify(
      {
        browser: browser.version(),
        externalRequests: external,
        nodePeakRssKiB: process.resourceUsage().maxRSS,
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
