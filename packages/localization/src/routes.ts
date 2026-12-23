import metadata from "../../../content/localization/locales.json" with { type: "json" };
import releasePolicy from "../../../content/localization/release-policy.json" with { type: "json" };

export type Language = {
  status: "UI_AVAILABLE" | "UI_REVIEW_PENDING";
  review: string;
  direction: "ltr" | "rtl";
};
export const languageRegistry: Record<string, Language> = metadata as Record<
  string,
  Language
>;
export const initialReleaseLanguages = releasePolicy.initialLanguages;
export const publishedLanguages = initialReleaseLanguages.filter(
  (tag) => languageRegistry[tag]?.status === "UI_AVAILABLE",
);

export function routeLocale(
  pathname: string,
  supported = Object.keys(languageRegistry),
) {
  const segment = pathname.split("/")[1];
  return supported.find((tag) => tag.toLowerCase() === segment);
}

export function unprefixedPath(pathname: string) {
  const prefix = routeLocale(pathname);
  return prefix ? pathname.slice(prefix.length + 1) || "/" : pathname;
}

export function localePath(path: string, locale?: string) {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  if (
    !/^\/(?![/\\])/u.test(path) ||
    [...pathname].some(
      (character) => character.charCodeAt(0) <= 32 || character === "\\",
    ) ||
    /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)|%2f|%5c|%[01][0-9a-f]|%7f/i.test(pathname)
  ) {
    throw new Error("Expected an internal product path");
  }
  if (locale === undefined) return path;
  if (!Object.hasOwn(languageRegistry, locale))
    throw new Error("Unknown locale");
  return "/" + locale.toLowerCase() + unprefixedPath(path);
}
