import { defineConfig } from "astro/config";

export default defineConfig({
  output: "static",
  devToolbar: { enabled: false },
  integrations: [
    {
      name: "project-everyone-design-review",
      hooks: {
        "astro:config:setup": ({ command, injectRoute }) => {
          if (command !== "dev" && process.env.DESIGN_SYSTEM_REVIEW !== "1")
            return;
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
});
