import type { ContentKey } from "../../content-schema/src/model.ts";

export const learningEventType = "project-everyone:learning-request";
export type LearningAction =
  | "open"
  | "navigate"
  | "explanation-level"
  | "complete-request"
  | "bookmark-request"
  | "restore-position-request";
export type LearningEvent = {
  schemaVersion: 1;
  action: LearningAction;
  content: ContentKey;
  course?: ContentKey;
  level?: "easy" | "standard" | "expert";
  position?: string;
};
