import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canShowAd,
  groupDisciplines,
  layouts,
  type Layout,
} from "../../packages/design-system/src/layout.ts";
import {
  normalizeTheme,
  themes,
} from "../../packages/design-system/src/theme.ts";
import { states } from "../../packages/design-system/src/state.ts";

const read = (path: string) =>
  readFileSync(
    new URL("../../packages/design-system/src/styles/" + path, import.meta.url),
    "utf8",
  );
const baselineLight = {
  background: "#ffffff",
  text: "#222b35",
  "text-secondary": "#596674",
  primary: "#194b77",
  button: "#245a8d",
  surface: "#f5f7f8",
  border: "#dce1e6",
  selected: "#eaf2fa",
};
const baselineDark = {
  background: "#151c25",
  text: "#e6edf4",
  "text-secondary": "#acb9c7",
  primary: "#96c6f4",
  surface: "#202b38",
  border: "#354454",
};

describe("DESIGN-01C contracts", () => {
  it("retains approved palette and core typography, widths and breakpoints", () => {
    const tokens = read("tokens.css");
    const dark = read("themes.css");
    for (const [name, value] of Object.entries(baselineLight))
      expect(tokens).toContain(`--color-${name}: ${value}`);
    for (const [name, value] of Object.entries(baselineDark))
      expect(dark).toContain(`--color-${name}: ${value}`);
    for (const token of [
      "75rem",
      "1.625rem",
      "13.5625rem",
      "2.125rem",
      "11.0625rem",
      "53.125rem",
      "37.5rem",
      "0.875rem",
      "--text-learning: 1rem",
      "1.75rem",
      "1.125rem",
    ])
      expect(tokens).toContain(token);
  });

  it.each(themes)("accepts %s theme", (value) =>
    expect(normalizeTheme(value)).toBe(value),
  );
  it.each([null, "", "sepia", 42, {}])(
    "uses System on invalid preference %j",
    (value) => {
      expect(normalizeTheme(value)).toBe("system");
    },
  );

  it("makes loading, empty, error, offline, permission and success distinct by text", () => {
    const labels = Object.values(states).map(({ title }) => title);
    expect(labels).toEqual([
      "불러오는 중",
      "항목 없음",
      "오류",
      "오프라인",
      "권한 필요",
      "완료",
    ]);
    expect(states.error.tone).toBe("error");
  });

  it("allows a new discipline without a group or UI change and avoids duplicates", () => {
    const a = { id: "discipline:01", name: "수학" };
    const b = { id: "discipline:new", name: "새 분야" };
    expect(
      groupDisciplines(
        [a, b],
        [{ name: "분류", ids: [a.id, a.id, "missing"] }],
      ),
    ).toEqual([
      { name: "분류", items: [a] },
      { name: "추가 학문 분야", items: [b] },
    ]);
  });

  it("only permits eligible ordinary learning layouts", () => {
    const eligible = Object.keys(layouts).filter((layout) =>
      canShowAd({ layout: layout as Layout, eligible: true }),
    );
    expect(eligible).toEqual([
      "portal",
      "subjects",
      "lesson",
      "assessment",
      "dashboard",
      "lab",
    ]);
    expect(canShowAd({ layout: "portal", eligible: false })).toBe(false);
  });

  it.each([{ childMode: true }, { examInProgress: true }, { printing: true }])(
    "blocks contextual ads %j",
    (context) => {
      expect(canShowAd({ layout: "portal", eligible: true, ...context })).toBe(
        false,
      );
    },
  );
});

function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g) ?? [];
  const weights = [0.2126, 0.7152, 0.0722];
  return channels.reduce((total, chunk, index) => {
    const s = parseInt(chunk, 16) / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    return total + linear * (weights[index] ?? 0);
  }, 0);
}

it("checks meaningful text and interactive borders against the three palettes", () => {
  const palettes = [
    read("tokens.css"),
    ...[
      ...read("themes.css").matchAll(
        /:root\[data-theme="(?:dark|contrast)"\] \{([^}]+)\}/g,
      ),
    ].map((entry) => entry[1]!),
  ];
  expect(palettes).toHaveLength(3);
  const pairs = [
    ["text", "background", 4.5],
    ["text-secondary", "background", 4.5],
    ["text-secondary", "surface", 4.5],
    ["primary", "background", 4.5],
    ["on-button", "button", 4.5],
    ["error", "surface", 4.5],
    ["success", "surface", 4.5],
    ["warning", "surface", 4.5],
    ["edge", "background", 3],
    ["focus", "background", 3],
  ] as const;
  for (const palette of palettes) {
    const colors = new Map(
      [...palette.matchAll(/--color-([\w-]+): (#[a-f0-9]{6});/gi)].map(
        ([, name, hex]) => [name, hex],
      ),
    );
    for (const [foreground, background, minimum] of pairs) {
      const a = luminance(colors.get(foreground)!);
      const b = luminance(colors.get(background)!);
      expect(
        (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        foreground + " / " + background,
      ).toBeGreaterThanOrEqual(minimum);
    }
  }
});
