import en from "../../../content/localization/messages/en.json" with { type: "json" };

export type MessageKey = keyof typeof en;
export type Messages = Partial<Record<MessageKey, string>>;
export const messageKeys = Object.keys(en) as MessageKey[];
const placeholders = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g;

export function englishTextKeys(messages: Messages) {
  return messageKeys.filter(
    (key) => messages[key] === undefined || messages[key] === en[key],
  );
}

export function parseCatalog(raw: string): Record<string, unknown> {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a message dictionary");
  // JSON.parse alone silently overwrites repeated keys. The string token scanner
  // also handles escaped quotes, so an escaped spelling of a key is detected.
  const objects: Set<string>[] = [];
  for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"|[{}:]|\S/gu)) {
    const text = token[0];
    if (text === "{") objects.push(new Set());
    else if (text === "}") objects.pop();
    else if (
      text.startsWith('"') &&
      /^\s*:/u.test(raw.slice(token.index! + text.length))
    ) {
      const key = JSON.parse(text) as string;
      const keys = objects.at(-1);
      if (keys?.has(key)) throw new Error("Duplicate message key: " + key);
      keys?.add(key);
    }
  }
  return value as Record<string, unknown>;
}

export function checkSectionMessages(
  source: Record<string, unknown>,
  copy: Record<string, unknown>,
  path = "",
) {
  for (const key of Object.keys(copy))
    if (!Object.hasOwn(source, key))
      throw new Error("Unknown section message: " + path + key);
  for (const [key, original] of Object.entries(source)) {
    const translated = copy[key];
    const field = path + key;
    if (typeof original === "string") {
      if (
        typeof translated !== "string" ||
        !translated.trim() ||
        /[<>]/u.test(translated)
      )
        throw new Error("Missing or unsafe section message: " + field);
      const parameters = (value: string) =>
        Array.from(value.matchAll(placeholders), (match) => match[1])
          .sort()
          .join(",");
      if (parameters(original) !== parameters(translated))
        throw new Error("Mismatched section parameters: " + field);
    } else {
      if (
        !translated ||
        typeof translated !== "object" ||
        Array.isArray(translated)
      )
        throw new Error("Missing section: " + field);
      checkSectionMessages(
        original as Record<string, unknown>,
        translated as Record<string, unknown>,
        field + ".",
      );
    }
  }
}

export function translator(locale: string, messages: Messages) {
  const number = new Intl.NumberFormat(locale);
  return (key: MessageKey, values: Record<string, string | number> = {}) =>
    (messages[key] ?? en[key]).replace(placeholders, (_, name: string) => {
      const value = values[name];
      if (value === undefined)
        throw new Error("Missing message parameter: " + name);
      return typeof value === "number" ? number.format(value) : value;
    });
}
export type Translate = ReturnType<typeof translator>;

export function checkMessages(
  messages: Record<string, unknown>,
  complete: boolean,
) {
  for (const [key, value] of Object.entries(messages)) {
    if (!Object.hasOwn(en, key)) throw new Error("Unknown message: " + key);
    if (typeof value !== "string" || !value.trim() || /[<>]/u.test(value)) {
      throw new Error("Expected plain text for " + key);
    }
    const fields = (input: string) =>
      Array.from(input.matchAll(placeholders), (match) => match[1])
        .sort()
        .join(",");
    if (fields(value) !== fields(en[key as MessageKey]))
      throw new Error("Mismatched parameters for " + key);
  }
  if (complete && Object.keys(messages).length !== messageKeys.length)
    throw new Error("Missing messages");
}

export function resultMessage(
  locale: string,
  search: boolean,
  total: number,
): MessageKey {
  const singular = new Intl.PluralRules(locale).select(total) === "one";
  return search
    ? singular
      ? "resultTotalOne"
      : "resultTotal"
    : singular
      ? "courseTotalOne"
      : "courseTotal";
}

export function direction(locale: string) {
  return [
    "Arab",
    "Hebr",
    "Thaa",
    "Nkoo",
    "Adlm",
    "Rohg",
    "Syrc",
    "Samr",
    "Mand",
  ].includes(new Intl.Locale(locale).maximize().script ?? "")
    ? "rtl"
    : "ltr";
}

export function formats(locale: string) {
  return {
    number: (value: number) => new Intl.NumberFormat(locale).format(value),
    percent: (ratio: number) =>
      new Intl.NumberFormat(locale, { style: "percent" }).format(ratio),
    currency: (value: number, currency: string) =>
      new Intl.NumberFormat(locale, { style: "currency", currency }).format(
        value,
      ),
    unit: (value: number, unit: string) =>
      new Intl.NumberFormat(locale, { style: "unit", unit }).format(value),
    civilDate: (value: string) =>
      new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeZone: "UTC",
      }).format(new Date(value + "T00:00:00Z")),
    time: (value: Date, timeZone: string) =>
      new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(
        value,
      ),
    language: (tag: string) =>
      new Intl.DisplayNames([locale], { type: "language" }).of(tag) ?? tag,
    region: (code: string) =>
      new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code,
  };
}
