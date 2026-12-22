import {
  openLearningCatalog,
  type LearningCatalog,
  type Replacement,
} from "../../../../packages/learning-engine/src/catalog.ts";
import type { TranslationSignal } from "../../../../packages/localization/src/content.ts";
import {
  canonical,
  sha256,
} from "../../../../packages/content-schema/src/canonical.ts";
import type { SnapshotManifest } from "../../../../packages/content-schema/src/snapshot.ts";

declare const __LEARNING_REVIEW__: boolean;
declare const __LEARNING_REVIEW_STORE__: string | null;
declare const __LEARNING_REVIEW_SIGNALS__: TranslationSignal[];
declare const __LEARNING_REVIEW_REPLACEMENTS__: Replacement[];
declare const __PUBLIC_RELEASE__: {
  store: string;
  manifestHash: string;
} | null;

export const learningReview = __LEARNING_REVIEW__;
export const learningReviewReplacements = __LEARNING_REVIEW_REPLACEMENTS__;
export const publicRelease = __PUBLIC_RELEASE__;
export const authorizedManifest = (manifest: SnapshotManifest) =>
  publicRelease !== null &&
  manifest.channel === "public" &&
  sha256(canonical(manifest)) === publicRelease.manifestHash;
let loaded: Promise<LearningCatalog | undefined> | undefined;

export function getLearningCatalog() {
  return (loaded ??= publicRelease
    ? openLearningCatalog(
        publicRelease.store,
        { channel: "public", authorize: authorizedManifest },
        { replacements: learningReviewReplacements },
      )
    : learningReview && __LEARNING_REVIEW_STORE__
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
