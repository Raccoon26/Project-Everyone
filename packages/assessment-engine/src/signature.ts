import type { QuestionType } from "../../content-schema/src/questions.ts";
import type { Option } from "./contracts.ts";

function normalized(text: string) {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

export function questionSignature(input: {
  type: QuestionType;
  prompt: string;
  choices?: Option[];
  fields?: Option[];
  categories?: Option[];
  stimulus?: string;
  media?: string[];
}) {
  return JSON.stringify([
    input.type,
    normalized(input.prompt),
    (input.choices ?? []).map(({ text }) => normalized(text)).sort(),
    (input.fields ?? []).map(({ text }) => normalized(text)),
    (input.categories ?? []).map(({ text }) => normalized(text)).sort(),
    input.stimulus ? normalized(input.stimulus) : null,
    [...(input.media ?? [])].sort(),
  ]);
}
