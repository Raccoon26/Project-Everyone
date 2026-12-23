import { describe, expect, it } from "vitest";
import {
  cleanValues,
  countryCode,
  defaults,
  languageChoice,
  lookupCountry,
  needsCountry,
  readPreferences,
  regions,
  estimateBootstrapRequests,
} from "../../packages/localization/src/preferences.ts";
import {
  checkMessages,
  direction,
  formats,
  resultMessage,
  translator,
} from "../../packages/localization/src/messages.ts";
import {
  initialReleaseLanguages,
  languageRegistry,
  localePath,
  publishedLanguages,
  routeLocale,
} from "../../packages/localization/src/routes.ts";
import {
  learningView,
  regionalView,
} from "../../packages/localization/src/content.ts";

import worker from "../../infrastructure/locale-bootstrap/worker.ts";
import contract from "../../infrastructure/locale-bootstrap/contract.json" with { type: "json" };
import { projectCloudflareAccountId } from "../../tools/cloudflare-account.ts";
import { type PublicRecord } from "../../packages/content-schema/src/publication.ts";
const supported = Object.keys(languageRegistry);
const choices = { setting: defaults(), supported };
it("keeps the initial three-language target separate from UI availability and expansion", () => {
  expect(initialReleaseLanguages).toEqual(["ko", "ja", "en"]);
  expect(supported.length).toBeGreaterThanOrEqual(33);
  expect(publishedLanguages).toEqual(
    initialReleaseLanguages.filter(
      (tag) => languageRegistry[tag]?.status === "UI_AVAILABLE",
    ),
  );
  expect(publishedLanguages).not.toContain("fr");
});
describe("initial language and preferences", () => {
  it.each([
    ["JP", "ja"],
    ["KR", "ko"],
    ["US", "en"],
    ["CN", "zh-Hans"],
    ["TW", "zh-Hant"],
    ["BR", "pt"],
    ["VN", "vi"],
  ])("%s suggests %s in preview", (country, expected) => {
    expect(
      languageChoice({ ...choices, country, browser: ["en-US"] }),
    ).toMatchObject({ locale: expected, source: "country" });
  });
  it.each([
    ["CA", "fr-CA", "fr"],
    ["CA", "en-CA", "en"],
    ["CH", "de-CH", "de"],
    ["CH", "fr-CH", "fr"],
    ["BE", "ar", "nl"],
  ])(
    "%s considers %s within its mapped languages",
    (country, browser, locale) => {
      expect(
        languageChoice({ ...choices, country, browser: [browser] }).locale,
      ).toBe(locale);
    },
  );
  it("preserves explicit URL intent, manual preferences and existing explanation language", () => {
    const setting = {
      ...defaults(),
      manual: {
        displayLocale: "ko",
        explanationLocale: "fr",
        targetLocale: "en",
        supportLocale: "de",
        country: "JP",
        subdivision: "JP-13",
      },
    };
    expect(
      languageChoice({
        setting,
        supported,
        account: { displayLocale: "en" },
        country: "US",
      }),
    ).toEqual({ locale: "ko", explanationLocale: "fr", source: "saved" });
    expect(
      languageChoice({ setting, supported, explicit: "ja", country: "CN" }),
    ).toEqual({ locale: "ja", explanationLocale: "fr", source: "url" });
    expect(
      languageChoice({
        ...choices,
        account: { displayLocale: "en" },
        country: "KR",
      }),
    ).toMatchObject({ locale: "en", source: "account" });
    expect(
      languageChoice({
        ...choices,
        country: "KR",
        setting: { ...defaults(), manual: { displayLocale: "en" } },
      }),
    ).toMatchObject({ locale: "en", source: "saved" });
    expect(setting.manual).toEqual({
      displayLocale: "ko",
      explanationLocale: "fr",
      targetLocale: "en",
      supportLocale: "de",
      country: "JP",
      subdivision: "JP-13",
    });
  });
  it("skips country lookup for manual, account, explicit, persisted automatic and disabled states", () => {
    expect(needsCountry(defaults(), supported)).toBe(true);
    expect(needsCountry(defaults(), supported, "ja")).toBe(false);
    expect(
      needsCountry(defaults(), supported, undefined, { displayLocale: "en" }),
    ).toBe(false);
    expect(
      needsCountry(
        { ...defaults(), manual: { displayLocale: "ko" } },
        supported,
      ),
    ).toBe(false);
    expect(needsCountry({ ...defaults(), autoEnabled: false }, supported)).toBe(
      false,
    );
    const setting = {
      ...defaults(),
      automatic: { locale: "ja", source: "country" as const },
    };
    expect(
      languageChoice({
        setting: { ...setting, manual: { displayLocale: "ko" } },
        supported,
        country: "US",
      }),
    ).toMatchObject({ locale: "ko", explanationLocale: "ja" });

    expect(needsCountry(setting, supported)).toBe(false);
    expect(languageChoice({ setting, supported, country: "CN" }).locale).toBe(
      "ja",
    );
    expect(languageChoice({ ...choices, country: "XX" })).toMatchObject({
      locale: "en",
      source: "default",
    });
    expect(
      languageChoice({
        setting: defaults(),
        supported: publishedLanguages,
        browser: ["ko"],
        country: "JP",
      }),
    ).toMatchObject({ locale: "ko", source: "browser" });
  });
  it("migrates older data, ignores corrupt or unavailable values and clears only incompatible regional choices", () => {
    const values = {
      displayLocale: "ja",
      targetLocale: "en",
      country: "JP",
      subdivision: "JP-13",
    };
    expect(
      readPreferences(JSON.stringify({ schemaVersion: 0, values }), supported)
        .manual,
    ).toEqual(values);
    expect(readPreferences("{", supported)).toEqual(defaults());
    expect(
      readPreferences(
        JSON.stringify({ schemaVersion: 1, manual: values }),
        publishedLanguages,
      ).manual.displayLocale,
    ).toBeUndefined();
    expect(cleanValues({ ...values, country: "DE" }, supported)).toEqual({
      displayLocale: "ja",
      targetLocale: "en",
      country: "DE",
    });
    expect(
      cleanValues(
        { ...values, curriculumId: "invented", curriculumYear: 2026 },
        supported,
      ).curriculumId,
    ).toBeUndefined();
    expect(regions.curricula).toHaveLength(0);
  });
  it("validates language URLs and preserves path, query and fragment during switching", () => {
    expect(
      localePath("/en/courses/calculus-1/?q=x%2Fy#main-content", "zh-Hant"),
    ).toBe("/zh-hant/courses/calculus-1/?q=x%2Fy#main-content");
    expect(routeLocale("/zh-hans/subjects/")).toBe("zh-Hans");
    expect(routeLocale("/ES/subjects/")).toBeUndefined();
    for (const path of [
      "//bad.invalid",
      "/\\bad.invalid",
      "/../take",
      "/courses/%2E%2e/file",
      "/foo/%2Fbad",
    ])
      expect(() => localePath(path, "en")).toThrow();
    expect(() => localePath("/", "unknown")).toThrow();
  });
});

describe("country bootstrap safety", () => {
  it("reads only Cloudflare metadata and sends a private no-store response", async () => {
    const spoofed = new Request("http://127.0.0.1/api/locale-bootstrap", {
      headers: { "CF-IPCountry": "CN", "X-Country": "DE" },
    });
    const output = worker.fetch(spoofed);
    expect(await output.json()).toEqual({ country: null });
    expect(output.headers.get("cache-control")).toBe("private, no-store");
    const supported = Object.assign(new Request(spoofed), {
      cf: { country: "JP", city: "synthetic" },
    });
    expect(await worker.fetch(supported).json()).toEqual({ country: "JP" });
    expect(worker.fetch(new Request("http://127.0.0.1/en/")).status).toBe(404);
    expect(worker.fetch(new Request(spoofed, { method: "POST" })).status).toBe(
      405,
    );
    expect(contract.account_id).toBe(projectCloudflareAccountId);
    expect(contract.assets.run_worker_first).toEqual(["/api/locale-bootstrap"]);
    expect(
      [0, 100, 1000, 10000, 50000, 100000].map((count) =>
        estimateBootstrapRequests(count),
      ),
    ).toEqual([0, 100, 1000, 10000, 50000, 100000]);
  });
  it("handles 429, 500, malformed, mismatched, empty and interrupted responses", async () => {
    const fake = (response: Response) =>
      (() => Promise.resolve(response)) as typeof fetch;
    for (const response of [
      new Response(null, { status: 429 }),
      new Response(null, { status: 500 }),
      new Response("invalid"),
      Response.json({ country: "ZZ" }),
      Response.json({ country: "JP", city: "synthetic" }),
      Response.json({ country: null }),
    ]) {
      expect(await lookupCountry(fake(response))).toBeUndefined();
    }
    expect(await lookupCountry(fake(Response.json({ country: "JP" })))).toBe(
      "JP",
    );
    const stall: typeof fetch = (_, options) =>
      new Promise((_, reject) =>
        options?.signal?.addEventListener("abort", () =>
          reject(new Error("abort")),
        ),
      );
    expect(await lookupCountry(stall, 5)).toBeUndefined();
    expect(countryCode("T1")).toBeUndefined();
  });
});

describe("formatting and safe learning projection", () => {
  it("uses Intl and fails closed on unknown message keys, executable text and wrong parameters", () => {
    const en = formats("en-US");
    expect(en.number(1234.56)).toBe("1,234.56");
    expect(en.percent(0.125)).toBe("13%");
    expect(en.currency(120, "JPY")).toContain("120");
    expect(en.unit(12, "kilometer")).toContain("12");
    expect(en.time(new Date("2026-12-13T23:00:00Z"), "Asia/Tokyo")).toContain(
      "8:00",
    );
    expect(en.civilDate("2026-12-13")).toBe("Dec 13, 2026");
    expect(translator("en", {})("coursesPage", { page: 2 })).toContain("2");
    expect(resultMessage("en", true, 1)).toBe("resultTotalOne");
    expect(resultMessage("en", true, 2)).toBe("resultTotal");
    expect(() => checkMessages({ unexpected: "word" }, false)).toThrow();
    expect(() =>
      checkMessages({ home: "<script>alert(1)</script>" }, false),
    ).toThrow();
    expect(() => checkMessages({ coursesPage: "{bad}" }, false)).toThrow();
    for (const tag of ["ar", "he", "fa", "ur"])
      expect(direction(tag)).toBe("rtl");
    expect(direction("zh-Hant")).toBe("ltr");
  });
  const original = {
    id: "concept:demo",
    revision: 1,
    kind: "concept",
    title: "한국어 원문",
    locale: "ko",
    scope: { kind: "international" },
    changedOn: "2026-12-01",
    change: "initial",
    impact: "none",
    relearn: false,
    disciplines: [],
    links: [],
    data: { summary: "Synthetic" },
    fingerprint: "synthetic",
    sources: [],
  } satisfies PublicRecord;
  const translated = {
    ...original,
    id: "translation:demo",
    locale: "ja",
    kind: "translation",
    links: [{ role: "original", target: { id: original.id, revision: 1 } }],
  } satisfies PublicRecord;
  it("resolves verified exact translations, stale ones, pending/withdrawn status and unavailable originals", () => {
    const key = { id: original.id, revision: 1 };
    expect(
      learningView([original, translated], key, { explanationLocale: "ja" })
        .explanation,
    ).toMatchObject({ state: "translated", lang: "ja" });
    expect(
      learningView(
        [original, translated, { ...original, revision: 2 }],
        { ...key, revision: 2 },
        { explanationLocale: "ja" },
      ).explanation,
    ).toMatchObject({ state: "stale-translation", lang: "ko" });
    expect(
      learningView([original], key, { explanationLocale: "fr" }).explanation
        .state,
    ).toBe("unsupported-locale");
    for (const state of ["withdrawn", "review-pending"] as const) {
      expect(
        learningView([original], key, { explanationLocale: "ja" }, [
          { original: key, locale: "ja", state },
        ]).explanation,
      ).toMatchObject({ state, lang: "ko" });
    }
    expect(
      learningView([translated], key, { explanationLocale: "ja" }).explanation
        .state,
    ).toBe("unavailable");
  });
  it("preserves locale independence and suppresses expired high-risk review content", () => {
    const record: PublicRecord = {
      ...original,
      kind: "regionalContent",
      scope: { kind: "subdivision", country: "JP", subdivision: "JP-13" },
      data: {
        domain: "law",
        dates: {
          asOf: "2026-12-01",
          effectiveOn: "2026-12-01",
          reviewedOn: "2026-12-01",
          reviewBy: "2027-01-01",
        },
      },
    };
    expect(
      regionalView([record], { country: "KR", asOf: "2026-12-29" }),
    ).toEqual([]);
    expect(
      regionalView([record], {
        country: "JP",
        subdivision: "JP-13",
        asOf: "2026-12-29",
      })[0]?.content?.locale,
    ).toBe("ko");
    expect(
      regionalView([record], {
        country: "JP",
        subdivision: "JP-13",
        asOf: "2027-01-01",
      })[0]?.content,
    ).toBeUndefined();
  });
});

it("admits a 34th language and independently registered regional curriculum in an isolated catalog", () => {
  const candidate = {
    ...regions,
    countries: [...regions.countries, "NZ"],
    subdivisions: { ...regions.subdivisions, NZ: { "NZ-AUK": "Auckland" } },
    curricula: [
      {
        id: "curriculum:fixture",
        country: "NZ",
        name: "Fixture only",
        years: [2026, 2027],
      },
    ],
  };
  const locales = [...supported, "mi"];
  expect(routeLocale("/mi/subjects/", locales)).toBe("mi");
  const setting = defaults();
  expect(
    languageChoice({ setting, supported: locales, browser: ["mi-NZ"] }).locale,
  ).toBe("mi");
  expect(
    cleanValues(
      {
        displayLocale: "mi",
        country: "NZ",
        subdivision: "NZ-AUK",
        curriculumId: "curriculum:fixture",
        curriculumYear: "2027",
      },
      locales,
      candidate,
    ),
  ).toEqual({
    displayLocale: "mi",
    country: "NZ",
    subdivision: "NZ-AUK",
    curriculumId: "curriculum:fixture",
    curriculumYear: "2027",
  });
  expect(
    cleanValues(
      {
        country: "NZ",
        curriculumId: "curriculum:fixture",
        curriculumYear: "2023",
      },
      locales,
      candidate,
    ).curriculumYear,
  ).toBeUndefined();
});
