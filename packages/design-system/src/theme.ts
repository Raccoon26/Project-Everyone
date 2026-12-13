export const themes = ["light", "dark", "system", "contrast"] as const;
export type Theme = (typeof themes)[number];
export const themeStorageKey = "project-everyone.theme";

export function normalizeTheme(value: unknown): Theme {
  return themes.find((theme) => theme === value) ?? "system";
}
