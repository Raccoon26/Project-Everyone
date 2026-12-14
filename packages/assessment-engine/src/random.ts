export function seeded(seed: number) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error("Use a 32-bit unsigned seed");
  }
  let state = seed >>> 0;
  return (min: number, max: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    const fraction = ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
    return min + Math.floor(fraction * (max - min + 1));
  };
}
export function shuffle<T>(items: readonly T[], seed: number) {
  const result = [...items];
  const pick = seeded(seed);
  for (let index = result.length - 1; index > 0; index--) {
    const other = pick(0, index);
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}
export function utf8(value: string) {
  return new TextEncoder().encode(value);
}
export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
