import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      "design/baseline-01c/**",
      ".content-store/**",
      "**/dist/**",
      "**/dist-review/**",
      "**/dist-navigation-fixture/**",
      "**/dist-locale-preview/**",
      "**/dist-learning-review/**",
      "**/dist-question-review/**",
      "**/dist-grading-review/**",
      "**/.astro/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        URL: "readonly",
        performance: "readonly",
        PerformanceObserver: "readonly",
        requestAnimationFrame: "readonly",
        document: "readonly",
        localStorage: "readonly",
        Event: "readonly",
        TextEncoder: "readonly",
      },
    },
  },
];
