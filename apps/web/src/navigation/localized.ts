import {
  languageRegistry,
  localePath,
  routeLocale,
  unprefixedPath,
} from "../../../../packages/localization/src/routes.ts";
import {
  translator,
  englishTextKeys,
  type Messages,
} from "../../../../packages/localization/src/messages.ts";

declare const __LOCALIZATION_PREVIEW__: boolean;
declare const __LOCALE_ROUTES__: string[];
const preview = __LOCALIZATION_PREVIEW__;
const catalogs = import.meta.glob<Messages>(
  [
    "../../../../content/localization/messages/*.json",
    "!../../../../content/localization/messages/en.json",
  ],
  { import: "default" },
);

export function availableUiLanguages() {
  return __LOCALE_ROUTES__;
}
export async function localize(pathname: string) {
  const prefix = routeLocale(pathname, availableUiLanguages());
  const locale = prefix ?? "ko";
  const messages =
    (await catalogs[
      "../../../../content/localization/messages/" + locale + ".json"
    ]?.()) ?? {};
  const href = (path: string) => localePath(path, prefix);
  return {
    prefix,
    locale,
    t: translator(locale, messages),
    messages,
    englishTextKeys: locale === "en" ? 0 : englishTextKeys(messages).length,
    href,
    dir: languageRegistry[locale]?.direction ?? "ltr",
    path: unprefixedPath(pathname),
    preview,
  };
}
