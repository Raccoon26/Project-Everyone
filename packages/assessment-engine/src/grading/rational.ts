const abs = (value: bigint) => (value < 0n ? -value : value);

export function gcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b !== 0n) [a, b] = [b, a % b];
  return a || 1n;
}

export type Rational = { n: bigint; d: bigint };
export function rational(n: bigint, d = 1n): Rational {
  if (d === 0n) throw new RangeError("Zero denominator");
  const divisor = gcd(n, d) * (d < 0n ? -1n : 1n);
  return { n: n / divisor, d: d / divisor };
}
export const add = (a: Rational, b: Rational) =>
  rational(a.n * b.d + b.n * a.d, a.d * b.d);
export const negate = (a: Rational) => ({ n: -a.n, d: a.d });
export const multiply = (a: Rational, b: Rational) =>
  rational(a.n * b.n, a.d * b.d);
export const divide = (a: Rational, b: Rational) =>
  rational(a.n * b.d, a.d * b.n);
export const equal = (a: Rational, b: Rational) => a.n === b.n && a.d === b.d;
export const absolute = (a: Rational) => ({ n: abs(a.n), d: a.d });
export const atMost = (a: Rational, b: Rational) => a.n * b.d <= b.n * a.d;

export function parseNumber(source: string, decimal: "dot" | "comma") {
  const input = source.trim().replace(/^−/u, "-");
  if (input.length > 128) return;
  const fraction = /^([+-]?\d{1,64})\s*\/\s*(\d{1,64})$/u.exec(input);
  if (fraction) {
    const numerator = BigInt(fraction[1]!);
    const denominator = BigInt(fraction[2]!);
    if (denominator === 0n) return;
    return {
      value: rational(numerator, denominator),
      reduced: gcd(numerator, denominator) === 1n,
      significant: undefined,
      places: undefined,
    };
  }
  if (decimal === "comma" ? input.includes(".") : input.includes(",")) return;
  const match = /^([+-]?)(\d*)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/u.exec(
    decimal === "comma" ? input.replace(",", ".") : input,
  );
  if (!match) return;
  const [, sign, integer = "", fractional = "", rawExponent] = match;
  const digits = integer + fractional;
  const exponent = Number(rawExponent ?? 0);
  if (!digits || digits.length > 64 || Math.abs(exponent) > 64) return;
  const n = BigInt(digits) * (sign === "-" ? -1n : 1n);
  const places = fractional.length - exponent;
  const significant = digits.replace(/^0+/u, "");
  return {
    value:
      places >= 0
        ? rational(n, 10n ** BigInt(places))
        : rational(n * 10n ** BigInt(-places)),
    reduced: false,
    significant: significant
      ? fractional || rawExponent
        ? significant.length
        : significant.replace(/0+$/u, "").length
      : Math.max(1, fractional.length),
    places,
  };
}

export function round(value: Rational, places: number): Rational {
  const power = 10n ** BigInt(places);
  const magnitude = abs(value.n) * power;
  const rounded = (2n * magnitude + value.d) / (2n * value.d);
  return rational(value.n < 0n ? -rounded : rounded, power);
}
