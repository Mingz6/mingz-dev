// What Azure Static Web Apps answers for a URL, given staticwebapp.config.json and the built dist/.
// Run: npm run build && node --test tests/hosting.test.mjs (it builds dist/ itself when it is missing).
//
// serve() models this order (learn.microsoft.com/azure/static-web-apps/configuration):
//   1. a deployed file at the path, path/index.html or path.html: 200
//   2. else, with a navigationFallback whose exclude doesn't match the path: 200, the rewrite page
//   3. else: 404, with the responseOverrides["404"] page as the body
// What each step rests on:
//   - path and path/index.html: the "Trailing slash" section's default table (no trailingSlash set) serves
//     /about and /about/ from /about/index.html; the "Routes" section calls index.html the default file.
//   - path.html: not in the docs for the default mode (only the "never" and "auto" tables map /privacy to
//     privacy.html). It rests on a live probe of mingz.dev on 2026-12-07: /resume came back with
//     resume.html's 7,771 bytes, not the 404 page's 21,928. Check it with curl after a deploy.
//   - steps 2 and 3: the "Fallback routes" section (the fallback serves only requests that match no deployed
//     file) and "Response overrides". The same probe saw /blog/nope/ and /images/nope.png come back 200 with
//     the 404 page (step 2), and /_astro/nope.js, which the fallback excluded, come back 404 with it (step 3).
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dist = path.join(root, "dist")
const config = JSON.parse(readFileSync(path.join(root, "staticwebapp.config.json"), "utf8"))

if (!existsSync(path.join(dist, "index.html"))) {
  const r = spawnSync(path.join(root, "node_modules", ".bin", "astro"), ["build"], { cwd: root, encoding: "utf8" })
  assert.equal(r.status, 0, `astro build failed:\n${r.stdout}\n${r.stderr}`)
}

const isFile = p => existsSync(p) && statSync(p).isFile()

function deployed(urlPath) {
  const p = path.join(dist, decodeURIComponent(urlPath))
  return [p, `${p}.html`, path.join(p, "index.html")].some(isFile)
}

// A Static Web Apps wildcard: * matches anything, {a,b} matches a or b.
function glob(pattern) {
  const body = pattern
    .split(/(\*|\{[^}]*\})/)
    .map(part => {
      if (part === "*") return ".*"
      if (part.startsWith("{")) return `(${part.slice(1, -1).split(",").map(escape).join("|")})`
      return escape(part)
    })
    .join("")
  return new RegExp(`^${body}$`)
}
const escape = s => s.replace(/[.+?^$()|[\]\\]/g, "\\$&")

function serve(urlPath) {
  if (deployed(urlPath)) return { status: 200, page: urlPath }
  const fallback = config.navigationFallback
  if (fallback && !(fallback.exclude || []).some(p => glob(p).test(urlPath))) {
    return { status: 200, page: fallback.rewrite }
  }
  return { status: 404, page: config.responseOverrides?.["404"]?.rewrite }
}

// No page behind any of these. /projects/agent-harness-patterns/ is where rss.xml sent readers of that
// blog post until rss.xml.ts built links from the collection; feed readers still hold that old link.
const MISSING = ["/blog/no-such-post/", "/projects/agent-harness-patterns/", "/images/no-such.png", "/no-such-page", "/_astro/no-such.js"]

test("a URL with no page behind it answers 404, not 200", () => {
  for (const url of MISSING) {
    assert.ok(!deployed(url), `${url} exists in dist/, pick another probe`)
    assert.equal(serve(url).status, 404, `${url} answers 200, so a dead link looks alive to browsers, crawlers and link checkers`)
  }
})

test("the 404 answer shows the site's own 404 page", () => {
  const page = config.responseOverrides?.["404"]?.rewrite
  assert.equal(page, "/404.html")
  assert.ok(isFile(path.join(dist, page)), `dist${page} is not built`)
})

test("real pages are served from their own files", () => {
  for (const url of ["/", "/about", "/about/", "/blog/agent-harness-patterns", "/blog/agent-harness-patterns/", "/resume", "/rss.xml", "/sitemap-index.xml"]) {
    assert.deepEqual(serve(url), { status: 200, page: url }, `${url} is not served from a file in dist/`)
  }
})
