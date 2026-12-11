// Checks the built site's indexing signals. Build first, then run this:
//   npm run build && node --test tests/robots.test.mjs
// The resume at /resume/m1ngz-2026/ is unlisted on purpose: its page asks for
// noindex, and nothing on the site links to it. So the noindex has to reach the
// built <head>, and the sitemap must not hand the page to search engines.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"

const dist = new URL("../dist/", import.meta.url)
const read = path => readFileSync(new URL(path, dist), "utf8")

const RESUME = "resume/m1ngz-2026/index.html"

function head(html) {
  const match = html.match(/<head>([\s\S]*?)<\/head>/)
  assert.ok(match, "no <head> in the page")
  return match[1]
}

const robots = html => (head(html).match(/<meta\b[^>]*\bname="robots"[^>]*>/) || [])[0] || ""

function sitemapPaths() {
  const xml = read("sitemap-0.xml")
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname)
}

test("the unlisted resume asks for noindex in its <head>", () => {
  const tag = robots(read(RESUME))
  assert.match(tag, /content="[^"]*noindex/, `${RESUME} has no robots noindex meta in <head>`)
})

test("the sitemap leaves out the unlisted resume", () => {
  assert.ok(!sitemapPaths().includes("/resume/m1ngz-2026/"), "sitemap-0.xml lists /resume/m1ngz-2026/")
})

test("no page in the sitemap asks for noindex", () => {
  const paths = sitemapPaths()
  assert.ok(paths.length > 10, `sitemap-0.xml lists only ${paths.length} pages`)
  const noindexed = paths.filter(path => {
    const file = `${path.replace(/^\//, "")}index.html`
    assert.ok(existsSync(new URL(file, dist)), `sitemap URL ${path} has no dist/${file}`)
    return /noindex/.test(robots(read(file)))
  })
  assert.deepEqual(noindexed, [], "pages in the sitemap that also ask not to be indexed")
})
