import {
  add,
  divide,
  equal,
  multiply,
  negate,
  parseNumber,
  rational,
  type Rational,
} from "./rational.ts";

type Polynomial = Rational[];
const zero = rational(0n);

function bounded(coefficients: Polynomial) {
  while (coefficients.length > 1 && coefficients.at(-1)!.n === 0n)
    coefficients.pop();
  if (
    coefficients.length > 9 ||
    coefficients.some(
      ({ n, d }) => n.toString().length > 96 || d.toString().length > 96,
    )
  )
    throw new RangeError("Polynomial limits");
  return coefficients;
}
function sum(a: Polynomial, b: Polynomial) {
  return bounded(
    Array.from({ length: Math.max(a.length, b.length) }, (_, i) =>
      add(a[i] ?? zero, b[i] ?? zero),
    ),
  );
}
function product(a: Polynomial, b: Polynomial) {
  const result: Polynomial = Array.from(
    { length: a.length + b.length - 1 },
    () => zero,
  );
  for (const [i, left] of a.entries())
    for (const [j, right] of b.entries())
      result[i + j] = add(result[i + j]!, multiply(left, right));
  return bounded(result);
}

export function polynomial(source: string, variable: string) {
  if (source.length > 256) throw new RangeError("Expression length");
  const input = source.trim().replace(/[−]/gu, "-");
  const tokens =
    input
      .match(/\d+(?:\.\d+)?|[a-z]|[()+*/^=-]|\s+|./gu)
      ?.filter((token) => token.trim()) ?? [];
  if (tokens.length > 96) throw new RangeError("Token limit");
  let position = 0;
  function atom(depth: number): Polynomial {
    if (depth > 16) throw new RangeError("Expression nesting limit");
    const token = tokens[position++];
    if (token === "+" || token === "-") {
      const terms = atom(depth + 1);
      return token === "-" ? terms.map(negate) : terms;
    }
    let value: Polynomial;
    if (token === "(") {
      value = expression(depth + 1);
      if (tokens[position++] !== ")")
        throw new SyntaxError("Unbalanced expression");
    } else if (token === variable) value = [zero, rational(1n)];
    else {
      const number = token && parseNumber(token, "dot");
      if (!number) throw new SyntaxError("Unsupported expression");
      value = [number.value];
    }
    if (tokens[position] === "^") {
      position++;
      const exponent = tokens[position++];
      if (!exponent || !/^[0-8]$/u.test(exponent) || Number(exponent) === 0)
        throw new SyntaxError("Unsupported exponent");
      let result = [rational(1n)];
      for (let i = 0; i < Number(exponent); i++)
        result = product(result, value);
      return result;
    }
    return value;
  }
  function term(depth: number) {
    let result = atom(depth);
    let divided = false;
    for (;;) {
      const operator = tokens[position];
      if (operator === "*" || operator === "/") {
        position++;
        const right = atom(depth);
        if (operator === "*") result = product(result, right);
        else {
          divided = true;
          if (right.length !== 1 || right[0]!.n === 0n)
            throw new SyntaxError("Requires a nonzero constant divisor");
          result = bounded(result.map((item) => divide(item, right[0]!)));
        }
      } else if (operator === variable || operator === "(") {
        if (divided)
          throw new SyntaxError("Use explicit parentheses after division");
        result = product(result, atom(depth));
      } else return result;
    }
  }
  function expression(depth: number) {
    let result = term(depth);
    while (tokens[position] === "+" || tokens[position] === "-") {
      const subtract = tokens[position++] === "-";
      const right = term(depth);
      result = sum(result, subtract ? right.map(negate) : right);
    }
    return result;
  }
  const left = expression(0);
  if (position === tokens.length)
    return { form: "polynomial" as const, terms: left };
  if (tokens[position++] !== "=") throw new SyntaxError("Unsupported token");
  const right = expression(0);
  if (position !== tokens.length) throw new SyntaxError("Unsupported equation");
  const difference = sum(left, right.map(negate));
  if (difference.length !== 2 || difference[1]!.n === 0n)
    throw new SyntaxError("Requires one linear solution");
  return {
    form: "linear-equation" as const,
    terms: [divide(negate(difference[0]!), difference[1]!)],
  };
}

export function samePolynomial(
  a: ReturnType<typeof polynomial>,
  b: ReturnType<typeof polynomial>,
) {
  return (
    a.form === b.form &&
    a.terms.length === b.terms.length &&
    a.terms.every((term, index) => equal(term, b.terms[index]!))
  );
}
