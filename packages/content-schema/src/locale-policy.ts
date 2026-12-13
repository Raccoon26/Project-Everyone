export function initialLanguage(input: {
  saved?: string;
  account?: string;
  country?: string;
  browser?: string[];
  supported: string[];
  countries: Record<string, string[]>;
}) {
  const supported = new Set(
    input.supported.filter((locale) => {
      try {
        return new Intl.Locale(locale).baseName === locale;
      } catch {
        return false;
      }
    }),
  );
  const explicit = (candidate?: string) =>
    candidate && supported.has(candidate) ? candidate : undefined;
  function browserMatch(value: string, choices: Set<string>) {
    try {
      const tag = new Intl.Locale(value);
      if (choices.has(tag.baseName)) return tag.baseName;
      const script = tag.maximize().script;
      return [...choices].find((choice) => {
        const other = new Intl.Locale(choice).maximize();
        return other.language === tag.language && other.script === script;
      });
    } catch {
      return undefined;
    }
  }
  const saved = explicit(input.saved);
  const account = explicit(input.account);
  const region =
    input.country &&
    /^[A-Z]{2}$/.test(input.country) &&
    Object.hasOwn(input.countries, input.country)
      ? (input.countries[input.country] ?? []).filter((locale) =>
          supported.has(locale),
        )
      : [];
  const preferred = input.browser ?? [];
  const local =
    preferred.map((tag) => browserMatch(tag, new Set(region))).find(Boolean) ??
    region[0];
  const browser = preferred
    .map((tag) => browserMatch(tag, supported))
    .find(Boolean);
  const picked = saved ?? account ?? local ?? browser ?? "en";
  return {
    displayLocale: picked,
    explanationLocale: picked,
    source: saved
      ? ("saved" as const)
      : account
        ? ("account" as const)
        : local
          ? ("country" as const)
          : browser
            ? ("browser" as const)
            : ("default" as const),
  };
}
