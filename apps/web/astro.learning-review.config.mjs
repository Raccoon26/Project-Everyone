import { defineConfig } from "astro/config";
import { productConfig } from "./astro.config.mjs";
const store = process.env.LEARNING_REVIEW_STORE;
if (!store)
  throw new Error(
    "Use pnpm build:learning-review to create a temporary test release",
  );
export default defineConfig(
  productConfig({
    localizationPreview: true,
    localeFilter: ["ko", "en", "ja", "ar"],
    learningReviewStore: store,
    learningMediaFiles: JSON.parse(process.env.LEARNING_MEDIA_FILES ?? "[]"),
    learningSignals: JSON.parse(process.env.LEARNING_REVIEW_SIGNALS ?? "[]"),
    learningReplacements: JSON.parse(
      process.env.LEARNING_REVIEW_REPLACEMENTS ?? "[]",
    ),
  }),
);
