// Checks the built home page. `npm test` builds first, then runs this.
// The GitHub profile README links to https://mingz.dev/#log as the "Full log",
// so the home page needs a #log anchor and every build-log entry on it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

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

test("every build-log entry is under #log", () => {
  const section = logSection()
  const missing = updates.filter(u => !section.includes(u.text)).map(u => u.date)
  assert.deepEqual(missing, [], `${missing.length} of ${updates.length} entries are not on the page`)
})

test("the 5 newest show without a click, the rest sit in <details>", () => {
  const section = logSection()
  const fold = section.indexOf("<details")
  assert.notEqual(fold, -1, "no <details> for older entries")
  for (const u of updates.slice(0, 5)) {
    const at = section.indexOf(u.text)
    assert.ok(at !== -1 && at < fold, `newest entry ${u.date} is not above the fold`)
  }
  for (const u of updates.slice(5)) {
    assert.ok(section.indexOf(u.text) > fold, `older entry ${u.date} is not inside <details>`)
  }
})
