// Build tests for content and the build itself: `npm test`.
// Each test copies the site into .fixtures/<name> (inside the repo so node_modules resolves),
// changes what it needs, runs `astro build` there and checks the output. The real dist/ is never touched.
import { after, test } from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const astro = path.join(root, "node_modules", ".bin", "astro")
const fixtures = path.join(root, ".fixtures")
const COPY = ["src", "public", "astro.config.mjs", "tailwind.config.mjs", "tsconfig.json", "package.json"]

// tests/edge-inputs.test.mjs builds its own copies under .fixtures/ in a parallel test process.
// Removing the whole folder here deleted them mid-copy, so remove only what this file made.
const made = new Set()
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
  try {
    fs.rmdirSync(fixtures)
  } catch {
    // not empty: another test file still has copies there
  }
})

// Copy the site, apply `change(dir)`, build it in UTC like CI does.
function buildFixture(name, change = () => {}) {
  const dir = path.join(fixtures, name)
  made.add(dir)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  for (const f of COPY) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true })
  change(dir)
  const r = spawnSync(astro, ["build"], { cwd: dir, encoding: "utf8", env: { ...process.env, TZ: "UTC" } })
  return { ok: r.status === 0, log: `${r.stdout}\n${r.stderr}`, dist: path.join(dir, "dist") }
}

function post(dir, name, frontmatter, body = "Body.") {
  fs.writeFileSync(path.join(dir, "src/content/blog", name), `---\n${frontmatter}\n---\n${body}\n`)
}

const GOOD = 'title: "Try"\nsummary: "s"\ndate: "Dec 06 2026"\ntags: ["test"]'

// A site path ("/blog/x/", "/_astro/a.webp") is served by a file in dist.
function served(dist, urlPath) {
  let p
  try {
    p = path.join(dist, decodeURIComponent(urlPath.split(/[?#]/)[0]))
  } catch {
    return false // a stray % ("/blog/100%/"): no server can map it to a file
  }
  return (fs.existsSync(p) && fs.statSync(p).isFile()) || fs.existsSync(path.join(p, "index.html"))
}

function htmlFiles(dir) {
  return fs.readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(".html")).map((f) => path.join(dir, f))
}

let site
function realSite() {
  site ??= buildFixture("site")
  assert.ok(site.ok, site.log)
  return site
}

test("every RSS item links to a page the build made", () => {
  const { dist } = realSite()
  const rss = fs.readFileSync(path.join(dist, "rss.xml"), "utf8")
  const links = [...rss.matchAll(/<item>[\s\S]*?<link>https:\/\/mingz\.dev([^<]*)<\/link>/g)].map((m) => m[1])
  assert.ok(links.length > 0, "rss.xml has no items")
  assert.deepEqual(links.filter((l) => !served(dist, l)), [])
  assert.equal(new Set(links).size, links.length, "two RSS items share a link")
})

test("every internal link and image in the built pages resolves", () => {
  const { dist } = realSite()
  const broken = []
  for (const file of htmlFiles(dist)) {
    const html = fs.readFileSync(file, "utf8")
    for (const m of html.matchAll(/<(?:a|img|source)\b[^>]*?\s(href|src|srcset)="([^"]+)"/g)) {
      for (const part of m[2].split(",")) {
        let url = part.trim().split(/\s+/)[0]
        if (url.startsWith("https://mingz.dev/")) url = url.slice("https://mingz.dev".length)
        if (!url || /^([a-z]+:|#|\/\/)/i.test(url)) continue
        const abs = url.startsWith("/") ? url : "/" + path.relative(dist, path.resolve(path.dirname(file), url))
        if (!served(dist, abs)) broken.push(`${path.relative(dist, file)} -> ${url}`)
      }
    }
  }
  assert.deepEqual(broken, [])
})

// Relative files named in the .md/.mdx under `content` whose name differs in case from the file on disk.
function caseMismatches(content) {
  const wrong = []
  for (const rel of fs.readdirSync(content, { recursive: true }).filter((f) => /\.mdx?$/.test(f))) {
    const file = path.join(content, rel)
    // Code blocks and `code` spans hold no file paths: handlers[0](event) is a call.
    const text = fs.readFileSync(file, "utf8").replace(/^ {0,3}(`{3,}|~{3,})[\s\S]*?^ {0,3}\1/gm, "").replace(/`[^`\n]+`/g, "")
    // ](./a.png), ](a.png), ](<./a b.png>) and src="./a.png"; a URL, a site path or an anchor is not a file here.
    for (const m of text.matchAll(/\]\(\s*(?:<([^>]+)>|([^)\s]+))|src=["']([^"']+)["']/g)) {
      const ref = m[1] ?? m[2] ?? m[3]
      if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(ref)) continue
      const name = ref.split(/[?#]/)[0]
      let target
      try {
        target = path.resolve(path.dirname(file), decodeURIComponent(name))
      } catch {
        target = path.resolve(path.dirname(file), name)
      }
      const dir = path.dirname(target)
      if (!fs.existsSync(dir) || !fs.readdirSync(dir).includes(path.basename(target))) wrong.push(`${rel} -> ${ref}`)
    }
  }
  return wrong
}

test("relative files named in content match the file name's case (macOS builds forgive it, Linux CI does not)", () => {
  assert.deepEqual(caseMismatches(path.join(root, "src/content")), [])
})

test("the case check also reads <./a b.png> and a file named without ./", () => {
  // Both build on a Mac with the wrong case and fail on Linux (R383, 2026-12-10): Vite reads
  // ![b](Certificate.png) as a relative import, and CommonMark allows spaces inside <...>.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mingz-dev-case-"))
  try {
    for (const f of ["my photo.png", "certificate.png"]) fs.writeFileSync(path.join(dir, f), "")
    fs.writeFileSync(path.join(dir, "index.md"), [
      "![a](<./My Photo.png>)", "![b](Certificate.png)",
      "![c](./certificate.png)", "![d](<./my photo.png>)", '![e](certificate.png "title")',
      "[f](https://x.dev/A.png) [g](/images/A.png) [h](#Top) [i](mailto:a@b.c)",
      "Code is not a file: `fns[0](arg)`", "```js\nhandlers[0](event)\n![j](Nope.png)\n```",
    ].join("\n\n"))
    assert.deepEqual(caseMismatches(dir), ["index.md -> ./My Photo.png", "index.md -> Certificate.png"])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("served() says no to a link with a stray %, instead of throwing", () => {
  // href="/blog/100%/" in a post's raw HTML threw "URIError: URI malformed" and named no page.
  assert.equal(served(root, "/blog/100%/"), false)
})

test("dates show the frontmatter day to a reader west of UTC", () => {
  // The /blog, /projects and /search lists render in the browser, so formatDate runs in the reader's zone.
  // CI builds in UTC: "Jun 7 2026" arrives as 2026-06-07T00:00Z.
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { formatDate } from "./src/lib/utils.ts"
    console.log(formatDate(new Date("2026-06-07T00:00:00Z")))`], {
    cwd: root, encoding: "utf8", env: { ...process.env, TZ: "America/Vancouver" },
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), "Jun 07, 2026")
})

test("a draft is not published, and a blog holding only a draft still builds", () => {
  const { ok, log, dist } = buildFixture("draft", (dir) => {
    for (const f of fs.readdirSync(path.join(dir, "src/content/blog"))) fs.unlinkSync(path.join(dir, "src/content/blog", f))
    post(dir, "secret-draft.md", `${GOOD}\ndraft: true`)
  })
  assert.ok(ok, log)
  assert.ok(!served(dist, "/blog/secret-draft/"), "draft page was built")
  for (const f of ["rss.xml", "sitemap-0.xml"]) {
    assert.ok(!fs.readFileSync(path.join(dist, f), "utf8").includes("secret-draft"), `draft is in ${f}`)
  }
})

for (const [name, frontmatter, why] of [
  ["blank-date", 'title: "T"\nsummary: "s"\ndate:\ntags: ["t"]', "ships as Dec 31 1969"],
  ["feb-30", 'title: "T"\nsummary: "s"\ndate: "Feb 30 2026"\ntags: ["t"]', "ships as Mar 2"],
  ["iso-feb-30", 'title: "T"\nsummary: "s"\ndate: "2026-02-30"\ntags: ["t"]', "ships as Mar 2"],
  ["empty-title", 'title: ""\nsummary: "s"\ndate: "Dec 06 2026"\ntags: ["t"]', 'ships a page titled " | MingZ"'],
  ["empty-summary", 'title: "T"\nsummary: ""\ndate: "Dec 06 2026"\ntags: ["t"]', "ships a card with no summary"],
]) {
  test(`frontmatter ${name} fails the build (it ${why})`, () => {
    const { ok, log } = buildFixture(name, (dir) => post(dir, `bad-${name}.md`, frontmatter))
    assert.ok(!ok, `build passed with ${name}`)
    assert.match(log, new RegExp(`bad-${name}\\.md`))
  })
}

test("frontmatter still accepts the date shapes in use", () => {
  const { ok, log, dist } = buildFixture("good-dates", (dir) => {
    post(dir, "d1.md", GOOD.replace('"Dec 06 2026"', '"Jun 7 2026"'))
    post(dir, "d2.md", GOOD.replace('"Dec 06 2026"', '"2026-02-28"'))
    post(dir, "d3.md", GOOD.replace('"Dec 06 2026"', "2026-02-28"))
  })
  assert.ok(ok, log)
  assert.match(fs.readFileSync(path.join(dist, "blog/d1/index.html"), "utf8"), /Jun 07, 2026/)
  for (const d of ["d2", "d3"]) assert.match(fs.readFileSync(path.join(dist, `blog/${d}/index.html`), "utf8"), /Feb 28, 2026/)
})

test("a build-log entry with a bad date fails the build instead of showing 'Invalid Date'", () => {
  const { ok, log } = buildFixture("updates-bad-date", (dir) => {
    const file = path.join(dir, "src/data/updates.json")
    const entries = JSON.parse(fs.readFileSync(file, "utf8"))
    entries.unshift({ date: "2026-13-01", text: "bad", tags: ["x"] })
    fs.writeFileSync(file, JSON.stringify(entries, null, 2))
  })
  assert.ok(!ok, "build passed with date 2026-13-01")
  assert.match(log, /2026-13-01/)
})
