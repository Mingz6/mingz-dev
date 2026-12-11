// Content and build checks. `npm test` builds the site first, then runs this.
// The first block reads that build in dist/. The others copy the repo to a temp
// folder, add one bad (or tricky) content file, and build the copy.
import { test, describe, after } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"

const root = join(import.meta.dirname, "..")
const SITE = "https://mingz.dev"

// ---------- helpers ----------

const walk = (d) =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

// Does a site path ("/blog/x/", "/images/a.png", "https://mingz.dev/rss.xml") exist in dist?
function inDist(dist, url) {
  let p
  try {
    p = decodeURIComponent(url.split("#")[0].split("?")[0])
  } catch {
    return false // a stray % ("/blog/100%/"): no server can map it to a file
  }
  if (p.startsWith(SITE)) p = p.slice(SITE.length) || "/"
  const f = join(dist, p)
  return (existsSync(f) && statSync(f).isFile()) || existsSync(join(f, "index.html"))
}

// Every internal href/src in the HTML, and every <link>/<loc> in the XML, that points at no file.
function brokenLinks(dist) {
  const bad = []
  for (const f of walk(dist).filter((f) => /\.(html|xml)$/.test(f))) {
    const text = readFileSync(f, "utf8")
    const page = "/" + relative(dist, f).replace(/index\.html$/, "")
    const re = f.endsWith(".xml") ? /<(?:link|loc)>([^<]+)<\/(?:link|loc)>/g : /(?:href|src)="([^"]+)"/g
    for (const [, u] of text.matchAll(re)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u) && !u.startsWith(SITE)) continue // external, mailto:, anchors
      const path = u.startsWith(SITE) ? u : new URL(u, "https://x" + page).pathname
      if (path.startsWith("/_image")) continue // Astro's image endpoint, served at runtime
      if (!inDist(dist, path)) bad.push(`${page} -> ${u}`)
    }
  }
  return bad
}

const temps = []
after(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })))

// A copy of the repo (no dist, no git) with node_modules cloned, so the build resolves normally.
// .fixtures/ is where tests/site.test.mjs builds its own copies, in a parallel test process:
// copying it would drag in half-built sites and can hit a file that is being deleted.
function fixture(name, files) {
  const dir = mkdtempSync(join(tmpdir(), `mingz-dev-${name}-`))
  temps.push(dir)
  cpSync(root, dir, {
    recursive: true,
    filter: (src) => !/^(node_modules|dist|\.astro|\.git|\.fixtures)(\/|$)/.test(relative(root, src)),
  })
  // Vite refuses a symlinked node_modules; an APFS clone (cp -c) is instant on a Mac.
  const cp = process.platform === "darwin" ? ["-cR"] : ["-R"]
  spawnSync("cp", [...cp, join(root, "node_modules"), join(dir, "node_modules")])
  for (const [path, text] of Object.entries(files)) writeFileSync(join(dir, path), text)
  return dir
}

const post = (frontmatter) => `---\n${frontmatter}\n---\n\nSome body text.\n`
const OK = 'summary: "S"\ntags: ["x"]'

function build(dir, { npmBuild = false, tz } = {}) {
  const [cmd, args] = npmBuild ? ["npm", ["run", "build"]] : ["npx", ["astro", "build"]]
  const env = { ...process.env, ...(tz && { TZ: tz }) }
  const r = spawnSync(cmd, args, { cwd: dir, env, encoding: "utf8" })
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` }
}

// Node re-reads TZ when it changes, so this is how a visitor's browser in that zone formats.
function inTimeZone(tz, fn) {
  const saved = process.env.TZ
  process.env.TZ = tz
  try {
    return fn()
  } finally {
    if (saved === undefined) delete process.env.TZ
    else process.env.TZ = saved
  }
}

// The day printed under the title of a built article page.
const articleDay = (html) => html.match(/#calendar"><\/use>\s*<\/svg>\s*([A-Z][a-z]{2} \d{2}, \d{4})/)?.[1]

// ---------- the real site, as `npm run build` left it in dist/ ----------

describe("built site", () => {
  const dist = join(root, "dist")

  test("dist exists (run `npm test`, which builds first)", () => {
    assert.ok(existsSync(join(dist, "index.html")), "no dist/index.html")
  })

  test("every rss.xml item links to a page that exists", () => {
    const rss = readFileSync(join(dist, "rss.xml"), "utf8")
    const links = [...rss.matchAll(/<item>[\s\S]*?<link>([^<]+)<\/link>/g)].map((m) => m[1])
    assert.ok(links.length > 0, "rss.xml has no items")
    assert.deepEqual(links.filter((u) => !inDist(dist, u)), [])
    assert.equal(new Set(links).size, links.length, "two RSS items share one link (readers drop one)")
  })

  test("rss.xml dates fall on the post's day for a reader in Vancouver and in Shanghai", () => {
    // pubDate was the frontmatter day at 00:00 GMT, which a feed reader in Vancouver shows as
    // 4 PM the day before (R383, 2026-12-10).
    const rss = readFileSync(join(dist, "rss.xml"), "utf8")
    const dates = [...rss.matchAll(/<pubDate>([^<]+)<\/pubDate>/g)].map((m) => new Date(m[1]))
    assert.ok(dates.length > 0, "rss.xml has no pubDate")
    const day = (d, timeZone) => d.toLocaleDateString("en-CA", { timeZone })
    const off = dates.filter((d) => ["America/Vancouver", "Asia/Shanghai"].some((tz) => day(d, tz) !== day(d, "UTC")))
    assert.deepEqual(off.map((d) => d.toUTCString()), [])
  })

  test("a link with a stray % is reported with its page, not thrown", () => {
    // Raw HTML in a post keeps href="/blog/100%/" as written; decodeURIComponent threw
    // "URIError: URI malformed" and the check named no page.
    const dist = mkdtempSync(join(tmpdir(), "mingz-dev-pct-"))
    temps.push(dist)
    writeFileSync(join(dist, "index.html"), '<a href="/blog/100%/">pct</a>')
    assert.deepEqual(brokenLinks(dist), ["/ -> /blog/100%/"])
  })

  test("no internal link or image points at a missing file", () => {
    // The 404 page's canonical tag names /404/; the page itself is /404.html. Harmless.
    const known = new Set(["/404.html -> https://mingz.dev/404/"])
    assert.deepEqual(brokenLinks(dist).filter((b) => !known.has(b)), [])
  })
})

// ---------- bad frontmatter must stop the build, and say where ----------

describe("frontmatter the build must reject", { concurrency: true }, () => {
  test("an empty title", () => {
    const dir = fixture("empty-title", { "src/content/blog/zz-test.md": post(`title: ""\n${OK}\ndate: "Dec 05 2026"`) })
    const r = build(dir)
    assert.notEqual(r.code, 0, "built a page with an empty <title> and <h1>")
    assert.match(r.out, /zz-test\.md/)
  })

  test("a repoUrl without https://", () => {
    // Rendered as href="github.com/..." it resolves to /projects/<slug>/github.com/... and 404s.
    const p = "src/content/projects/mcp-servers/index.md"
    const text = readFileSync(join(root, p), "utf8").replace(/^repoUrl: .*$/m, "repoUrl: github.com/Mingz6/mcp-servers")
    const r = build(fixture("repo-url", { [p]: text }))
    assert.notEqual(r.code, 0, "built a relative repo link")
    assert.match(r.out, /mcp-servers/)
  })

  test('a day that does not exist ("Feb 30 2026")', () => {
    const dir = fixture("feb30", { "src/content/blog/zz-test.md": post(`title: "T"\n${OK}\ndate: "Feb 30 2026"`) })
    const r = build(dir)
    assert.notEqual(r.code, 0, "built it, dated Mar 02, 2026")
    assert.match(r.out, /zz-test\.md/)
  })

  test("an unquoted YAML day that does not exist (2026-02-30)", {
    todo: "the YAML parser turns it into Mar 2 before the schema sees it; quote dates",
  }, () => {
    const dir = fixture("feb30-yaml", { "src/content/blog/zz-test.md": post(`title: "T"\n${OK}\ndate: 2026-02-30`) })
    assert.notEqual(build(dir).code, 0)
  })

  test("a misspelled key (Draft: true) instead of publishing the draft", () => {
    // Zod drops keys it doesn't know, so "Draft: true" left draft unset and the post went live,
    // in rss.xml and the sitemap too. A misspelled demoUrl ("demoURL") vanished the same way.
    const dir = fixture("typo-key", { "src/content/blog/zz-test.md": post(`title: "T"\n${OK}\ndate: "Dec 10 2026"\nDraft: true`) })
    const r = build(dir)
    assert.notEqual(r.code, 0, "built and published a post marked Draft: true")
    assert.match(r.out, /zz-test\.md/)
    assert.match(r.out, /Draft/, "the message names the key")
  })

  test("npm run build says why when the YAML is broken", () => {
    // A duplicate key. `astro check` used to exit 1 here and print nothing.
    const dir = fixture("dup-key", { "src/content/blog/zz-test.md": post(`title: "T"\ntitle: "T2"\n${OK}\ndate: "Dec 05 2026"`) })
    const r = build(dir, { npmBuild: true })
    assert.notEqual(r.code, 0)
    assert.match(r.out, /duplicated mapping key/)
    assert.match(r.out, /zz-test\.md/)
  })
})

// ---------- content that builds, checked for what it ships ----------

describe("content that builds", { concurrency: true }, () => {
  test("a draft gets no page, no RSS item and no sitemap entry", () => {
    const dir = fixture("draft", { "src/content/blog/zz-draft.md": post(`title: "ZZ DRAFT"\n${OK}\ndate: "Dec 05 2026"\ndraft: true`) })
    const r = build(dir)
    assert.equal(r.code, 0, r.out.slice(-2000))
    const dist = join(dir, "dist")
    assert.ok(!existsSync(join(dist, "blog/zz-draft")), "draft published at /blog/zz-draft/")
    assert.doesNotMatch(readFileSync(join(dist, "rss.xml"), "utf8"), /ZZ DRAFT/)
    assert.doesNotMatch(readFileSync(join(dist, "sitemap-0.xml"), "utf8"), /zz-draft/)
  })

  test("built in UTC (like CI), the /blog and /projects lists show a Vancouver visitor the article's day", async () => {
    // The lists render in the browser, so the visitor's timezone formats the date.
    const dir = fixture("tz-ci", {})
    const r = build(dir, { tz: "UTC" })
    assert.equal(r.code, 0, r.out.slice(-2000))
    const dist = join(dir, "dist")
    const { formatDate } = await import(join(root, "src/lib/utils.ts"))
    for (const c of ["blog", "projects"]) {
      const shipped = [...readFileSync(join(dist, c, "index.html"), "utf8").matchAll(/date&quot;:\[3,&quot;([^&]+)&quot;\]/g)].map((m) => m[1])
      const seen = inTimeZone("America/Vancouver", () => shipped.map((iso) => formatDate(new Date(iso))).sort())
      const pages = readdirSync(join(dist, c)).filter((s) => existsSync(join(dist, c, s, "index.html")))
      const days = pages.map((s) => articleDay(readFileSync(join(dist, c, s, "index.html"), "utf8"))).sort()
      assert.ok(shipped.length > 0, `no dates in /${c}/ list`)
      assert.deepEqual(seen, days, `/${c}/ list vs article pages`)
    }
  })

  test("built in Vancouver (like a Mac), an unquoted 2026-12-05 shows as Dec 05, 2026", () => {
    const dir = fixture("tz-mac", { "src/content/blog/zz-iso.md": post(`title: "ZZ ISO"\n${OK}\ndate: 2026-12-05`) })
    const r = build(dir, { tz: "America/Vancouver" })
    assert.equal(r.code, 0, r.out.slice(-2000))
    assert.equal(articleDay(readFileSync(join(dir, "dist/blog/zz-iso/index.html"), "utf8")), "Dec 05, 2026")
  })
})
