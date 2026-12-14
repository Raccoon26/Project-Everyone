import katex from "katex";

export function typesetFormula(source: string, displayMode: boolean) {
  if (
    !source.trim() ||
    source.length > 4096 ||
    /\\(?:def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|global|catcode|html[a-z]*|includegraphics|href|url|style|input|require|color|textcolor|colorbox|fcolorbox)\b/iu.test(
      source,
    )
  )
    return undefined;
  let depth = 0;
  for (const token of source.matchAll(/\\.|[{}]/gu)) {
    if (token[0] === "{") depth++;
    if (token[0] === "}") depth--;
    if (depth > 24 || depth < 0) return undefined;
  }
  if (depth !== 0) return undefined;
  try {
    return katex.renderToString(source, {
      output: "mathml",
      displayMode,
      throwOnError: true,
      strict: "error",
      trust: false,
      maxExpand: 100,
      maxSize: 12,
      macros: {},
    });
  } catch (error) {
    if (error instanceof katex.ParseError || error instanceof RangeError)
      return undefined;
    throw error;
  }
}
