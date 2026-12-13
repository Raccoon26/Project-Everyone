import type { MessageKey } from "../../../../packages/localization/src/messages.ts";
export const levelLabel = {
  easy: "lrEasy",
  standard: "lrStandard",
  expert: "lrExpert",
} as const satisfies Record<string, MessageKey>;
export const translationLabel = {
  original: "lrOriginal",
  translated: "lrTranslated",
  "stale-translation": "lrStale",
  "unsupported-locale": "lrNoTranslation",
  "review-pending": "lrTranslationPending",
  withdrawn: "lrTranslationWithdrawn",
  unavailable: "lrUnavailable",
} as const satisfies Record<string, MessageKey>;
export const kindLabels: Partial<Record<string, MessageKey>> = {
  explanation: "explanationLocale",
  definition: "lrDefinition",
  proof: "lrProof",
  derivation: "lrDerivation",
  example: "lrExample",
  summary: "lrSummary",
  glossary: "lrGlossary",
  reference: "lrSources",
  regionalContent: "countryRegion",
  learningResource: "lrLearningResource",
  answerExplanation: "lrSolution",
};
export const roleLabels: Partial<Record<string, MessageKey>> = {
  theory: "lrTheory",
  application: "lrApplication",
  note: "lrNote",
  caution: "lrCaution",
  alternativeSolution: "lrAlternativeSolution",
};
export const changes: Partial<Record<string, MessageKey>> = {
  initial: "lrChangeInitial",
  typo: "lrChangeTypo",
  wording: "lrChangeWording",
  translation: "lrChangeTranslation",
  explanation: "lrChangeExplanation",
  "academic-correction": "lrChangeAcademic",
  "answer-correction": "lrChangeAnswer",
  "concept-change": "lrChangeConcept",
  "curriculum-revision": "lrChangeCurriculum",
  "legal-revision": "lrChangeLegal",
  withdrawal: "lrChangeWithdrawal",
};
