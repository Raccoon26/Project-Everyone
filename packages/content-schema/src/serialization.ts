export const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function canonical(value: unknown): string {
  if (value === undefined)
    throw new TypeError("Cannot serialize an undefined value");
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const entries = Object.entries(value).filter(
    ([, item]) => item !== undefined,
  );
  entries.sort(([a], [b]) => order(a, b));
  return (
    "{" +
    entries
      .map(([key, item]) => JSON.stringify(key) + ":" + canonical(item))
      .join(",") +
    "}"
  );
}
