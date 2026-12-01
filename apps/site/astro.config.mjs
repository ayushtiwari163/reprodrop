// @ts-check
import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

// The site is served from GitHub Pages at https://ayushtiwari163.github.io/reprodrop/ for now.
// Moving to a custom domain is a configuration change: set SITE_URL and BASE_PATH=/.
const site = process.env.SITE_URL ?? "https://ayushtiwari163.github.io";
const base = process.env.BASE_PATH ?? "/reprodrop";

export default defineConfig({
  site,
  base,
  trailingSlash: "ignore",
  build: { format: "directory", inlineStylesheets: "never" },
  // React renders shared @reprodrop/ui components to static HTML. No component hydrates.
  integrations: [react(), sitemap()],
  vite: {
    // Keep every script an external file so the Content-Security-Policy can forbid inline scripts.
    build: { assetsInlineLimit: 0 },
  },
});
