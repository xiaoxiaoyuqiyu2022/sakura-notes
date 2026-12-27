import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";

export default defineConfig({
  site: "https://xiaoxiaoyuqiyu2022.github.io",
  base: "/sakura-notes",
  integrations: [sitemap()],
});