import { copyFile } from "node:fs/promises";
import { defineConfig } from "astro/config";
import languages from "../../content/localization/locales.json" with { type: "json" };

const reviewTags = [
  "ko",
  "en",
  "ja",
  "zh-Hans",
  "zh-Hant",
  "ar",
  "he",
  "fa",
  "ur",
  "de",
  "fr",
  "hi",
  "th",
];
export const productConfig = ({
  localizationPreview = false,
  localeFilter = reviewTags,
} = {}) => {
  const active = Object.keys(languages).filter((tag) =>
    localizationPreview
      ? localeFilter.includes(tag) || tag === "en" || tag === "ko"
      : languages[tag].status === "UI_AVAILABLE",
  );
  return {
    output: "static",
    vite: {
      define: {
        __NAVIGATION_FIXTURE__: "null",
        __LOCALIZATION_PREVIEW__: JSON.stringify(localizationPreview),
        __LOCALE_ROUTES__: JSON.stringify(active),
      },
    },
    ...(localizationPreview ? { outDir: "./dist-locale-preview" } : {}),
    devToolbar: { enabled: false },
    integrations: [
      {
        name: "project-everyone-localized-routes",
        hooks: {
          "astro:config:setup": ({ injectRoute }) => {
            const routes = {
              "": "index",
              "/subjects": "subjects/index",
              "/subjects/[...subject]": "subjects/[...subject]",
              "/courses": "courses/index",
              "/courses/[course]": "courses/[course]",
              "/courses/page/[page]": "courses/page/[page]",
              "/search": "search",
              "/settings": "settings",
              "/404": "404",
              "/[section]": "[section]",
              "/[...previous]": "[...previous]",
            };
            for (const locale of active) {
              for (const [pattern, view] of Object.entries(routes)) {
                injectRoute({
                  pattern: "/" + locale.toLowerCase() + pattern,
                  entrypoint: "./src/pages/" + view + ".astro",
                });
              }
            }
          },
          "astro:build:done": async ({ dir }) => {
            if (process.env.MEASURE_LOCALE_BUILD === "1")
              console.log(
                "Astro build max RSS KiB: " + process.resourceUsage().maxRSS,
              );
            await Promise.all(
              active.map((tag) => {
                const folder = tag.toLowerCase();
                return copyFile(
                  new URL(folder + "/404/index.html", dir),
                  new URL(folder + "/404.html", dir),
                );
              }),
            );
          },
        },
      },
      {
        name: "project-everyone-design-review",
        hooks: {
          "astro:config:setup": ({ command, injectRoute }) => {
            if (command !== "dev" && process.env.DESIGN_SYSTEM_REVIEW !== "1")
              return;
            injectRoute({
              pattern: "/foundation-check",
              entrypoint: "./src/review/FoundationCheck.astro",
            });
            injectRoute({
              pattern: "/design-system",
              entrypoint: "./src/review/Gallery.astro",
            });
            injectRoute({
              pattern: "/design-system/layouts/[variant]",
              entrypoint: "./src/review/LayoutReview.astro",
            });
          },
        },
      },
    ],
  };
};

export default defineConfig(productConfig());
