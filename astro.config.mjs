import mdx from "@astrojs/mdx"
import sitemap from "@astrojs/sitemap"
import solidJs from "@astrojs/solid-js"
import tailwind from "@astrojs/tailwind"
import { defineConfig } from "astro/config"
import rehypeExternalLinks from "rehype-external-links"

// https://astro.build/config
export default defineConfig({
  site: "https://mingz.dev",
  integrations: [
    mdx(),
    // The resume under /resume/ is unlisted (its page sets noindex), so it stays out of the sitemap.
    sitemap({ filter: page => !new URL(page).pathname.startsWith("/resume/") }),
    solidJs(),
    tailwind({ applyBaseStyles: false }),
  ],
  markdown: {
    rehypePlugins: [
      [rehypeExternalLinks, { target: "_blank", rel: ["noopener", "noreferrer"] }],
    ],
  },
})