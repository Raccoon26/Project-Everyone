import { defineConfig } from "astro/config";
import fixture from "../../tests/fixtures/navigation.json" with { type: "json" };
import product from "./astro.config.mjs";

export default defineConfig({
  ...product,
  outDir: "./dist-navigation-fixture",
  integrations: [],
  vite: {
    define: {
      ...product.vite.define,
      __NAVIGATION_FIXTURE__: JSON.stringify(fixture),
      __LOCALIZATION_PREVIEW__: "false",
      __EDUCATION_ROUTES__: "false",
      __LOCALE_ROUTES__: '["ko","en"]',
    },
  },
});
