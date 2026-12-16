import { defineConfig } from "astro/config";
import { productConfig } from "./astro.config.mjs";
const store = process.env.LEARNING_REVIEW_STORE;
if (!store || !process.env.QUESTION_REVIEW_VIEWS)
  throw new Error(
    "Use pnpm build:question-review to prepare a question release",
  );
export default defineConfig(
  productConfig({
    localizationPreview: true,
    localeFilter: ["ko", "en", "ja", "ar"],
    learningReviewStore: store,
    learningReplacements: JSON.parse(
      process.env.LEARNING_REVIEW_REPLACEMENTS ?? "[]",
    ),
    learningMediaFiles: JSON.parse(process.env.LEARNING_MEDIA_FILES ?? "[]"),
    questionReview: true,
    gradingReview: Boolean(process.env.GRADING_REVIEW_VIEWS),
    educationIndex: JSON.parse(process.env.EDUCATION_INDEX ?? "null"),
    educationAsOf: process.env.EDUCATION_AS_OF,
  }),
);
