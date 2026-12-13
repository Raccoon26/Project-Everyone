import { defineConfig } from "astro/config";
import { productConfig } from "./astro.config.mjs";
export default defineConfig(
  productConfig({
    localizationPreview: true,
    localeFilter: process.env.LOCALE_PREVIEW_TAGS?.split(","),
  }),
);
