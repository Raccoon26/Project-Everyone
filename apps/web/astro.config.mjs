import { copyFile, cp, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineConfig } from "astro/config";
import languages from "../../content/localization/locales.json" with { type: "json" };
import { publishedLanguages } from "../../packages/localization/src/routes.ts";
import { buildKnowledge } from "../../packages/knowledge-engine/src/build.ts";
import {
  canonical,
  sha256,
} from "../../packages/content-schema/src/canonical.ts";
import { fileURLToPath } from "node:url";
import { buildOffline } from "../../tools/build-offline.mjs";
import {
  buildReviewSearch,
  writeSearchRelease,
} from "../../tools/build-search.ts";
import {
  openEducationRelease,
  writeEducation,
} from "../../packages/content-schema/src/education-build.ts";

async function writeIndexPolicy(directory, origin) {
  if (!origin) {
    await writeFile(
      new URL("robots.txt", directory),
      "User-agent: *\nDisallow: /\n",
    );
    return;
  }
  const links = new Set();
  for (const name of await readdir(directory, { recursive: true })) {
    if (!name.endsWith(".html")) continue;
    const html = await readFile(join(fileURLToPath(directory), name), "utf8");
    const canonical = html.match(
      /<link\s+rel="canonical"\s+href="([^"]+)"/u,
    )?.[1];
    if (
      !canonical ||
      /<meta[^>]*name="robots"[^>]*content="[^"]*noindex/u.test(html)
    )
      continue;
    const url = new URL(canonical);
    if (url.origin !== origin) throw new Error("Unapproved canonical origin");
    links.add(url.href);
  }
  const xml = [...links]
    .sort()
    .map(
      (url) =>
        "<url><loc>" +
        url
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;") +
        "</loc></url>",
    )
    .join("");
  await writeFile(
    new URL("sitemap.xml", directory),
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      xml +
      "</urlset>",
  );
  await writeFile(
    new URL("robots.txt", directory),
    "User-agent: *\nDisallow: /admin/\nDisallow: /login/\nDisallow: /my-learning/\nSitemap: " +
      origin +
      "/sitemap.xml\n",
  );
}

export const productConfig = ({
  localizationPreview = false,
  localeFilter = Object.keys(languages),
  learningReviewStore = null,
  learningSignals = [],
  learningReplacements = [],
  learningMediaFiles = [],
  questionReview = false,
  gradingReview = false,
  educationIndex = null,
  educationAsOf = null,
  educationPublication = null,
  publicRelease = null,
  publicOrigin = null,
} = {}) => {
  if (
    publicRelease &&
    (learningReviewStore ||
      questionReview ||
      gradingReview ||
      localizationPreview)
  )
    throw new Error("Public and review content inputs are mutually exclusive");
  const questionEnabled = questionReview || Boolean(publicRelease);
  const gradingEnabled = gradingReview || Boolean(publicRelease);
  if (publicOrigin) {
    const site = new URL(publicOrigin);
    if (site.protocol !== "https:" || site.origin !== publicOrigin)
      throw new Error("Use the approved HTTPS public origin");
  }
  const publicSite =
    !localizationPreview && !learningReviewStore && !questionReview
      ? publicOrigin
      : null;
  let publicEducation;
  const knowledgeDirectory =
    publicRelease?.knowledgeDirectory ??
    (gradingReview && learningReviewStore
      ? join(learningReviewStore, "knowledge-data")
      : undefined);
  const active = Object.keys(languages).filter((tag) =>
    localizationPreview
      ? localeFilter.includes(tag) || tag === "en" || tag === "ko"
      : publishedLanguages.includes(tag),
  );
  const publicOffline =
    !learningReviewStore &&
    !questionReview &&
    !localizationPreview &&
    process.env.DESIGN_SYSTEM_REVIEW !== "1";
  return {
    output: "static",
    ...(publicSite && { site: publicSite }),
    vite: {
      define: {
        __NAVIGATION_FIXTURE__: "null",
        __LOCALIZATION_PREVIEW__: JSON.stringify(localizationPreview),
        __LOCALE_ROUTES__: JSON.stringify(active),
        __LEARNING_REVIEW__: JSON.stringify(Boolean(learningReviewStore)),
        __PUBLIC_RELEASE__: JSON.stringify(
          publicRelease
            ? {
                store: publicRelease.store,
                manifestHash: publicRelease.manifestHash,
              }
            : null,
        ),
        __QUESTION_ENABLED__: JSON.stringify(questionEnabled),
        __GRADING_ENABLED__: JSON.stringify(gradingEnabled),
        __GRADING_REVIEW__: JSON.stringify(gradingReview),
        __ACCOUNT_REVIEW__: JSON.stringify(gradingReview),
        __PRIVACY_ENABLED__: JSON.stringify(
          process.env.PE_PRIVACY_ENABLED === "1" && !localizationPreview,
        ),
        __ACCOUNT_ENABLED__: JSON.stringify(
          process.env.PE_ACCOUNT_ENABLED === "1" &&
            !gradingReview &&
            !localizationPreview,
        ),
        __QUESTION_REVIEW__: JSON.stringify(questionReview),
        __OFFLINE_ENABLED__: JSON.stringify(
          publicOffline || Boolean(learningReviewStore),
        ),
        __LEARNING_MEDIA_FILES__: JSON.stringify(learningMediaFiles),
        __LEARNING_REVIEW_STORE__: JSON.stringify(learningReviewStore),
        __LEARNING_REVIEW_SIGNALS__: JSON.stringify(learningSignals),
        __LEARNING_REVIEW_REPLACEMENTS__: JSON.stringify(learningReplacements),
        __EDUCATION_INDEX__: JSON.stringify(educationIndex),
        __EDUCATION_ROUTES__: "true",
        __EDUCATION_AS_OF__: JSON.stringify(educationAsOf),
      },
    },
    ...(questionReview
      ? {
          outDir: gradingReview
            ? "./dist-grading-review"
            : "./dist-question-review",
        }
      : learningReviewStore
        ? { outDir: "./dist-learning-review" }
        : localizationPreview
          ? { outDir: "./dist-locale-preview" }
          : {}),
    devToolbar: { enabled: false },
    integrations: [
      {
        name: "project-everyone-localized-routes",
        hooks: {
          "astro:config:setup": async ({ injectRoute, updateConfig }) => {
            if (publicOffline && educationPublication) {
              const release = await openEducationRelease(
                educationPublication.store,
                educationPublication.authorize,
              );
              const assets = await writeEducation(undefined, release.editions);
              updateConfig({
                vite: {
                  define: {
                    __EDUCATION_INDEX__: JSON.stringify(assets.index),
                    __EDUCATION_AS_OF__: JSON.stringify(release.manifest.asOf),
                  },
                },
              });
              publicEducation = release;
            }
            const assets = knowledgeDirectory
              ? await buildKnowledge(
                  publicRelease?.store ?? learningReviewStore,
                  knowledgeDirectory,
                  publicRelease
                    ? {
                        channel: "public",
                        authorize: (manifest) =>
                          sha256(canonical(manifest)) ===
                          publicRelease.manifestHash,
                      }
                    : { channel: "test" },
                  learningReplacements,
                )
              : undefined;
            updateConfig({
              vite: {
                define: {
                  __KNOWLEDGE_HASH__: JSON.stringify(
                    assets?.manifestHash ?? null,
                  ),
                },
              },
            });
            const routes = {
              "": "index",
              "/subjects": "subjects/index",
              "/subjects/[...subject]": "subjects/[...subject]",
              "/courses": "courses/index",
              "/courses/[course]": "courses/[course]",
              "/courses/page/[page]": "courses/page/[page]",
              "/search": "search",
              "/settings": "settings",
              "/login": "login",
              "/404": "404",
              "/[section]": "[section]",
              "/[...previous]": "[...previous]",
            };
            const learningRoutes = {
              "/learn": "IndexPage",
              "/courses/[course]/textbook": "TextbookPage",
              "/courses/[course]/units/[unit]/[...revision]": "UnitPage",
              "/concepts/[concept]/[...revision]": "ConceptPage",
              ...(learningReviewStore || publicRelease
                ? {
                    "/learn/recovery/[id]": "RecoveryPage",
                    "/learn/catalog/[...classification]": "ClassificationPage",
                  }
                : {}),
            };
            if (gradingReview) {
              injectRoute({
                pattern: "/en/privacy-review/",
                entrypoint: "./src/account/PrivacyReview.astro",
              });
              injectRoute({
                pattern: "/progress-check/",
                entrypoint: "./src/progress/Benchmark.astro",
              });
              injectRoute({
                pattern: "/review-check/",
                entrypoint: "./src/progress/ReviewBenchmark.astro",
              });
              injectRoute({
                pattern: "/planning-check/",
                entrypoint: "./src/progress/PlanningBenchmark.astro",
              });
            }
            if (gradingEnabled)
              injectRoute({
                pattern: "/grading-bank/feedback/[id]",
                entrypoint: "./src/assessment/Feedback.astro",
              });
            if (questionEnabled) {
              injectRoute({
                pattern: "/question-bank/items/[id]",
                entrypoint: "./src/assessment/Fragment.astro",
              });
            }
            for (const prefix of [
              "",
              ...active.map((tag) => "/" + tag.toLowerCase()),
            ]) {
              for (const route of ["/curricula/", "/exams/"])
                injectRoute({
                  pattern: prefix + route,
                  entrypoint: "./src/education/Explorer.astro",
                });
              injectRoute({
                pattern: prefix + "/teachers/print/",
                entrypoint: "./src/printing/Studio.astro",
              });
              injectRoute({
                pattern: prefix + "/laboratory/",
                entrypoint: "./src/laboratory/Index.astro",
              });
              if (gradingReview)
                injectRoute({
                  pattern: prefix + "/admin/",
                  entrypoint: "./src/editorial/Studio.astro",
                });
              if (gradingEnabled)
                injectRoute({
                  pattern: prefix + "/laboratory/[slug]/[revision]/",
                  entrypoint: "./src/laboratory/Experiment.astro",
                });
              injectRoute({
                pattern: prefix + "/offline/",
                entrypoint: "./src/offline/Offline.astro",
              });
              injectRoute({
                pattern: prefix + "/knowledge/",
                entrypoint: "./src/knowledge/Knowledge.astro",
              });
              injectRoute({
                pattern: prefix + "/my-learning/pathways/",
                entrypoint: "./src/knowledge/Knowledge.astro",
              });
              injectRoute({
                pattern: prefix + "/my-learning/[...view]",
                entrypoint: "./src/progress/Management.astro",
              });
              injectRoute({
                pattern: prefix + "/my-learning/planning/[...planning]",
                entrypoint: "./src/progress/Planning.astro",
              });
              injectRoute({
                pattern: prefix + "/my-learning/mistakes/",
                entrypoint: "./src/progress/Review.astro",
              });
              injectRoute({
                pattern: prefix + "/my-learning/review/[...review]",
                entrypoint: "./src/progress/Review.astro",
              });
              if (questionEnabled)
                injectRoute({
                  pattern: prefix + "/practice",
                  entrypoint: "./src/assessment/Practice.astro",
                });
              for (const [pattern, view] of Object.entries(learningRoutes)) {
                injectRoute({
                  pattern: prefix + pattern,
                  entrypoint: "./src/learning/" + view + ".astro",
                });
              }
            }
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
            await writeIndexPolicy(dir, publicSite);
            if (knowledgeDirectory)
              await cp(
                knowledgeDirectory,
                fileURLToPath(new URL("knowledge-data/", dir)),
                { recursive: true },
              );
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
            if (publicRelease) {
              // The approved-content builder emits the question/search/print and
              // offline assets after the HTML fragments have been rendered.
              return;
            }
            if (publicEducation) {
              const root = fileURLToPath(dir);
              const output = await writeEducation(
                root,
                publicEducation.editions,
              );
              const search = await buildReviewSearch({
                root,
                store: educationPublication.store,
                policy: {
                  channel: "public",
                  authorize: (manifest) =>
                    manifest.releaseId === publicEducation.manifest.releaseId &&
                    educationPublication.authorize(manifest),
                },
                replacements: [],
              });
              await buildOffline(root, {
                release: publicEducation.manifest.releaseId,
                education: output.packs,
                search,
              });
            } else if (!learningReviewStore)
              await writeSearchRelease(
                fileURLToPath(dir),
                "public-unpublished",
                "public",
                [],
                {},
              );
            if (publicOffline && !publicEducation)
              await buildOffline(fileURLToPath(dir));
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
