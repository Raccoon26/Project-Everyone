import {
  openLearningCatalog,
  type LearningCatalog,
  type Replacement,
} from "../../../../packages/learning-engine/src/catalog.ts";
import type { TranslationSignal } from "../../../../packages/localization/src/content.ts";

declare const __LEARNING_REVIEW__: boolean;
declare const __LEARNING_REVIEW_STORE__: string | null;
declare const __LEARNING_REVIEW_SIGNALS__: TranslationSignal[];
declare const __LEARNING_REVIEW_REPLACEMENTS__: Replacement[];

export const learningReview = __LEARNING_REVIEW__;
export const learningReviewReplacements = __LEARNING_REVIEW_REPLACEMENTS__;
let loaded: Promise<LearningCatalog | undefined> | undefined;

export function getLearningCatalog() {
  // Product release authority is supported by the reader API and remains disconnected.
  // A preview flag, environment variable, or active-pointer file cannot authorize product content.
  return (loaded ??=
    learningReview && __LEARNING_REVIEW_STORE__
      ? openLearningCatalog(
          __LEARNING_REVIEW_STORE__,
          { channel: "test" },
          {
            translations: __LEARNING_REVIEW_SIGNALS__,
            replacements: learningReviewReplacements,
          },
        )
      : Promise.resolve(undefined));
}
