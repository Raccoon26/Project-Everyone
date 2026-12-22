import {
  openLabs,
  type Lab,
} from "../../../../packages/learning-engine/src/lab-catalog.ts";
import { authorizedManifest, publicRelease } from "../learning/data.ts";

declare const __GRADING_REVIEW__: boolean;
declare const __LEARNING_REVIEW_STORE__: string | null;
let available: Promise<Lab[]> | undefined;
export function labs() {
  return (available ??= publicRelease
    ? openLabs(publicRelease.store, {
        channel: "public",
        authorize: authorizedManifest,
      })
    : __GRADING_REVIEW__ && __LEARNING_REVIEW_STORE__
      ? openLabs(__LEARNING_REVIEW_STORE__, { channel: "test" })
      : Promise.resolve([]));
}
