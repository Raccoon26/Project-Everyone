import en from "../../../content/localization/messages/en.json" with { type: "json" };

export type MessageKey = keyof typeof en;
export type Messages = Partial<Record<MessageKey, string>>;
export const messageKeys = Object.keys(en) as MessageKey[];
const placeholders = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g;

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
