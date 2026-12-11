// Content inputs nobody had tried on this site (challenge run R246, 2026-12-07).
// Each build runs on a copy of the site in .fixtures/edge-inputs/<name>/ with one input added,
// in UTC like the deploy. The copies are removed afterwards (KEEP_FIXTURES=1 keeps them).
//
//   node --test tests/edge-inputs.test.mjs
//   LINKCHECK=1 node --test tests/edge-inputs.test.mjs   # also fetches every external link in src/content
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const FX = path.join(ROOT, ".fixtures", "edge-inputs")
const SKIP = new Set(["node_modules", "dist", ".git", ".astro", ".fixtures"])
const FM = 'summary: "A try."\ndate: "Dec 07 2026"\ntags: ["try"]'

function copySite(name) {
  const dir = path.join(FX, name)
  fs.rmSync(dir, { recursive: true, force: true })
  for (const name of fs.readdirSync(ROOT)) {
    if (!SKIP.has(name)) fs.cpSync(path.join(ROOT, name), path.join(dir, name), { recursive: true })
  }
  // The copy gets no node_modules: it sits inside the repo, so the build finds the repo's packages
  // from there, and Vite and Astro keep their caches in the copy (<copy>/node_modules/.vite, .astro).
  // A link to the repo's node_modules made every copy write the repo's one Vite cache.
  return dir
}

const ASTRO = path.join(ROOT, "node_modules/astro/astro.js")

function astroBuild(dir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ASTRO, "build"], {
      cwd: dir,
      env: { ...process.env, TZ: "UTC", ASTRO_TELEMETRY_DISABLED: "1" },
    })
    let out = ""
    child.stdout.on("data", (d) => (out += d))
    child.stderr.on("data", (d) => (out += d))
    child.on("close", (code) => resolve({ code, out, dir }))
  })
}

function site(name, edit) {
  const dir = copySite(name)
  edit(dir)
  return astroBuild(dir)
}

const write = (dir, rel, text) => fs.writeFileSync(path.join(dir, rel), text)
const post = (dir, file, frontmatter, body = "Body.\n") =>
  write(dir, `src/content/blog/${file}`, `---\n${frontmatter}\n---\n\n${body}`)
const bytes = (dir, rel) => fs.statSync(path.join(dir, "dist", rel)).size

// Start every build at once; each test waits for its own.
const builds = {
  windowsPath: site("windows-path", (dir) =>
    // In a double-quoted YAML string "\b" is a backspace and "\a" a bell.
    post(dir, "zz-windows-path.md", `title: "Moving C:\\build to D:\\apps"\n${FM}`)),
  hugePost: site("huge-post", (dir) =>
    post(dir, "zz-huge.md", `title: "Huge"\n${FM}`, ("Lorem ipsum dolor sit amet. ".repeat(40) + "\n\n").repeat(900))),
  dotSlug: site("dot-slug", (dir) => post(dir, "zz-up.md", `title: "Up"\n${FM}\nslug: "../../outside"`)),
  emptySlug: site("empty-slug", (dir) => post(dir, "zz-empty.md", `title: "Empty slug"\n${FM}\nslug: ""`)),
  oneProject: site("one-project", (dir) => {
    const projects = path.join(dir, "src/content/projects")
    for (const name of fs.readdirSync(projects)) {
      if (name !== "worker-center") fs.rmSync(path.join(projects, name), { recursive: true })
    }
  }),
  // Slugs that built before the slug check existed and must keep building.
  heldSlugs: site("held-slugs", (dir) => {
    post(dir, "zz-draft-empty.md", `title: "Draft with no slug"\n${FM}\ndraft: true\nslug: ""`)
    post(dir, "zz-trailing.md", `title: "Trailing slash"\n${FM}\nslug: "zz-trailing/"`)
  }),
  // U+FFFE is no control character in Unicode's table, but XML 1.0 has no place for it either.
  nonCharacter: site("non-character", (dir) =>
    post(dir, "zz-nonchar.md", `title: "Byte order \\uFFFE mark"\n${FM}`)),
}

after(() => {
  if (process.env.KEEP_FIXTURES) return
  fs.rmSync(FX, { recursive: true, force: true })
  try {
    fs.rmdirSync(path.dirname(FX))
  } catch {
    // not empty: tests/site.test.mjs still has copies there
  }
})

test("every copy builds with a Vite cache of its own", async () => {
  // Vite keys its dependency cache on the root folder, so copies that share one cache folder each
  // rebuild it. Builds started at once then collide there: one in a few runs died with
  // "ENOTEMPTY: directory not empty, rmdir .../node_modules/.vite/deps" and failed a test by chance.
  for (const [name, build] of Object.entries(builds)) {
    const { code, dir } = await build
    const cache = path.join(dir, "node_modules/.vite")
    if (!fs.existsSync(cache)) {
      // Only a build that stopped before Vite started may have none.
      assert.notEqual(code, 0, `${name}: the build passed and left no Vite cache in its copy, so it used one outside`)
      continue
    }
    const real = fs.realpathSync(cache)
    assert.ok(real.startsWith(fs.realpathSync(dir) + path.sep), `${name}: its Vite cache is ${real}, shared with every other copy`)
  }
})

test("a quoted Windows path in a title stops the build instead of breaking rss.xml", async () => {
  const { code, out, dir } = await builds.windowsPath
  if (code === 0) {
    const rss = fs.readFileSync(path.join(dir, "dist/rss.xml"), "utf8")
    // XML 1.0 has no backspace or bell; one such character makes feed readers drop the whole feed.
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(rss, /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/, "rss.xml carries a control character")
  }
  assert.notEqual(code, 0, "build passed with a backspace in a title")
  assert.match(out, /zz-windows-path/)
  assert.match(out, /control character/)
  assert.match(out, /\btitle has a control character/, "the message names the field")
})

test("U+FFFE in a title stops the build: XML 1.0 has no such character either", async () => {
  const { code, out, dir } = await builds.nonCharacter
  if (code === 0) {
    const rss = fs.readFileSync(path.join(dir, "dist/rss.xml"), "utf8")
    assert.doesNotMatch(rss, /[\uFFFE\uFFFF]/, "rss.xml carries U+FFFE")
  }
  assert.notEqual(code, 0, "build passed with U+FFFE in a title")
  assert.match(out, /zz-nonchar/)
})

test("a draft with an empty slug and a slug with a trailing slash still build", async () => {
  // A draft gets no page, RSS item or sitemap entry, so its slug can do no harm.
  // "zz-trailing/" builds the same page as "zz-trailing".
  const { code, out, dir } = await builds.heldSlugs
  assert.equal(code, 0, out.slice(-2000))
  assert.ok(fs.existsSync(path.join(dir, "dist/blog/zz-trailing/index.html")), "the trailing-slash post has no page")
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "dist/rss.xml"), "utf8"), /Draft with no slug/)
})

test("list pages don't ship every post body", async () => {
  // A 1 MB post. The cards and the search read slug, collection and data, never the body.
  const { code, out, dir } = await builds.hugePost
  assert.equal(code, 0, out.slice(-2000))
  for (const page of ["blog/index.html", "search/index.html"]) {
    assert.ok(bytes(dir, page) < 300_000, `${page} is ${bytes(dir, page)} bytes`)
  }
})

test('slug "../../outside" stops the build instead of writing outside dist/', async () => {
  const { code, out, dir } = await builds.dotSlug
  assert.equal(fs.existsSync(path.join(dir, "outside")), false, "the build wrote outside/index.html next to dist/")
  assert.notEqual(code, 0, "build passed")
  assert.match(out, /zz-up/)
})

test('slug "" stops the build instead of dropping the post', async () => {
  const { code, out } = await builds.emptySlug
  assert.notEqual(code, 0, "build passed; the post got no page and its neighbours link to /blog/")
  assert.match(out, /zz-empty/)
})

test("an only entry doesn't link to itself as prev and next", async () => {
  const { code, out, dir } = await builds.oneProject
  assert.equal(code, 0, out.slice(-2000))
  const html = fs.readFileSync(path.join(dir, "dist/projects/worker-center/index.html"), "utf8")
  assert.equal(html.match(/href="\/projects\/worker-center"/g)?.length ?? 0, 0)
})

test(
  "a cached image cut short by a killed build is not shipped again",
  { todo: "Astro copies a cached image without checking it (node_modules/astro/dist/assets/build/generate.js:91). The deploy builds on a fresh runner, so only local builds ship it." },
  async () => {
    const dir = copySite("cut-cache")
    const config = path.join(dir, "astro.config.mjs")
    fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace('site: "https://mingz.dev",', 'site: "https://mingz.dev",\n  cacheDir: "./.cache",'))
    assert.equal((await astroBuild(dir)).code, 0)
    const cache = path.join(dir, ".cache/assets")
    const file = fs.readdirSync(cache).find((f) => f.startsWith("phones."))
    const full = fs.statSync(path.join(cache, file)).size
    fs.truncateSync(path.join(cache, file), Math.floor(full / 3)) // what a kill during the write leaves
    assert.equal((await astroBuild(dir)).code, 0)
    assert.equal(bytes(dir, `_astro/${file}`), full)
  },
)

test("external links in src/content are not dead", { skip: !process.env.LINKCHECK && "set LINKCHECK=1 (fetches each link)" }, async () => {
  const links = new Map()
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name)
    if (e.isDirectory()) return walk(p)
    if (!/\.mdx?$/.test(e.name)) return
    fs.readFileSync(p, "utf8").split("\n").forEach((line, i) => {
      for (const [url] of line.matchAll(/https?:\/\/[^\s)\]"'<>`]+/g)) {
        const clean = url.replace(/[.,;:]+$/, "")
        if (/^https?:\/\/(localhost|127\.|10\.|192\.168\.)/.test(clean)) continue // a LAN address in a guide
        if (!links.has(clean)) links.set(clean, `${path.relative(ROOT, p)}:${i + 1}`)
      }
    })
  })
  walk(path.join(ROOT, "src/content"))
  const dead = []
  await Promise.all([...links].map(async ([url, where]) => {
    try {
      const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (link check)" } })
      if (res.status === 404 || res.status === 410) dead.push(`${res.status} ${url} (${where})`)
    } catch (e) {
      dead.push(`${e.name} ${url} (${where})`)
    }
  }))
  assert.deepEqual(dead, [])
})
