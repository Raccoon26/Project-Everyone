import english from "../../../../content/localization/sections/en.json" with { type: "json" };

type Catalog = typeof english;
export type Section = keyof Catalog;
export type SectionLabels<S extends Section> = Catalog[S];
const copies = import.meta.glob<Partial<Catalog>>(
  "../../../../content/localization/sections/*.json",
  { eager: true, import: "default" },
);

export function sectionLocale(locale: string, section: Section) {
  return copies[`../../../../content/localization/sections/${locale}.json`]?.[
    section
  ]
    ? locale
    : "en";
}
export function sectionLabels<S extends Section>(
  locale: string,
  section: S,
): Catalog[S] {
  return (
    copies[`../../../../content/localization/sections/${locale}.json`]?.[
      section
    ] ?? english[section]
  );
}
