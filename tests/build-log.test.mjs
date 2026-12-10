// Checks the built home page. `npm test` builds first, then runs this.
// The GitHub profile README links to https://mingz.dev/#log as the "Full log",
// so the home page needs a #log anchor on the build log. The log shows the 5
// newest entries; older ones stay off the page until the owner picks their wording.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"

const root = new URL("../", import.meta.url)
const html = readFileSync(new URL("dist/index.html", root), "utf8")
const updates = JSON.parse(readFileSync(new URL("src/data/updates.json", root), "utf8"))
  .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())

const decode = s => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")

function logSection() {
  const start = html.search(/<section\b[^>]*\bid="log"/)
  assert.notEqual(start, -1, 'dist/index.html has no <section id="log">')
  const end = html.indexOf("</section>", start)
  return decode(html.slice(start, end))
}

test("the build log has a #log anchor", () => {
  logSection()
})

test("the 5 newest entries are under #log, newest first", () => {
  const section = logSection()
  const at = updates.slice(0, 5).map(u => section.indexOf(u.text))
  assert.ok(at.every(i => i !== -1), `newest entries missing from #log: ${updates.slice(0, 5).filter((u, i) => at[i] === -1).map(u => u.date)}`)
  assert.deepEqual([...at].sort((a, b) => a - b), at, "the 5 newest are not in date order, newest first")
})

test("every blogSlug in the build log has a built post page", () => {
  const linked = updates.filter(u => u.blogSlug !== undefined)
  const missing = linked.filter(u => !existsSync(new URL(`dist/blog/${u.blogSlug.replace(/\/$/, "")}/index.html`, root)))
  assert.deepEqual(missing.map(u => `${u.date} ${u.blogSlug}`), [])
})
