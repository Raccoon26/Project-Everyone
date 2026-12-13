import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  validateFoundationRegistry,
  type FoundationRegistry,
} from "../../packages/content-schema/src/index.ts";

function fixture(): FoundationRegistry {
  return JSON.parse(
    readFileSync(
      new URL("../../content/foundation/registry.json", import.meta.url),
      "utf8",
    ),
  );
}

describe("Foundation content registry", () => {
  it("covers the initial classification and independent locale and country settings", () => {
    const data = validateFoundationRegistry(fixture());
    expect(data.disciplines.map(({ name }) => name)).toEqual([
      "수학",
      "통계학",
      "물리학",
      "화학",
      "생명과학",
      "지구과학",
      "우주과학",
      "공학",
      "컴퓨터과학",
      "외국어",
      "언어학",
      "인문학",
      "사회과학",
      "경제학",
      "경영학",
      "법학",
      "의학·보건",
      "예술",
      "생활교육",
      "직업교육",
      "교육학",
      "시험·자격증",
    ]);
    expect(data.locales).toHaveLength(33);
    expect(data.settings).toMatchObject({
      displayLocale: "ko",
      targetLocale: "ja",
      country: "JP",
    });
  });

  it("accepts a new discipline, locale and country through data alone", () => {
    const data = fixture();
    data.disciplines.push({ id: "discipline:additional", name: "추가 학문" });
    data.locales.push("ro");
    data.regions.push({ code: "RO" });
    data.settings.country = "RO";
    delete data.settings.subdivision;
    expect(validateFoundationRegistry(data).disciplines).toHaveLength(23);
  });

  it.each<[string, (data: FoundationRegistry) => void, RegExp]>([
    [
      "duplicate content ID",
      (data) => data.records.push(data.records[0]!),
      /Duplicate content ID/,
    ],
    [
      "broken reference",
      (data) => {
        data.records[1]!.references[0]!.id = "concept:missing";
      },
      /Missing reference/,
    ],
    [
      "unknown locale",
      (data) => {
        data.settings.displayLocale = "ro";
      },
      /Unknown locale/,
    ],
    [
      "subdivision outside the selected country",
      (data) => {
        data.settings.subdivision = "KR-11";
      },
      /Subdivision/,
    ],
    [
      "revision mismatch",
      (data) => {
        data.records[0]!.revision += 1;
      },
      /revision mismatch/,
    ],
    [
      "unverified publication",
      (data) => {
        data.records[0]!.state = "public";
      },
      /Unverified publication/,
    ],
    [
      "unsupported schema version",
      (data) => {
        Object.assign(data, { schemaVersion: 2 });
      },
      /schemaVersion/,
    ],
    [
      "unregistered discipline",
      (data) => {
        data.records[0]!.disciplines = ["discipline:missing"];
      },
      /Unknown discipline/,
    ],
  ])("rejects %s", (_label, modify, error) => {
    const data = fixture();
    modify(data);
    expect(() => validateFoundationRegistry(data)).toThrow(error);
  });

  it("requires an expert review for high-risk publication after ordinary checks pass", () => {
    const data = fixture();
    const record = data.records[0]!;
    record.state = "public";
    record.risk = "high";
    record.review = {
      revision: record.revision,
      accuracy: true,
      sourcesAndRights: true,
      accessibility: true,
      approved: true,
    };
    expect(() => validateFoundationRegistry(data)).toThrow(
      /Unverified publication/,
    );
    record.review.expert = true;
    expect(validateFoundationRegistry(data).records[0]?.state).toBe("public");
  });
});
