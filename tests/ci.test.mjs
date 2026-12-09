// The deploy workflow only builds, and the build passes with a dead internal link, an RSS item that
// points at the wrong page or a lost noindex tag. The tests in tests/ catch those, but only when
// someone runs them, so a workflow has to run them on every pull request to main.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"

const dir = new URL("../.github/workflows/", import.meta.url)
const workflows = readdirSync(dir)
  .filter(name => /\.ya?ml$/.test(name))
  .map(name => ({ name, text: readFileSync(new URL(name, dir), "utf8") }))

// Text checks, not a YAML parser: the repo has no YAML dependency of its own.
const runsOnPullRequestToMain = text => {
  const trigger = text.match(/^on:\s*\n((?:[ \t]+.*\n|\s*\n)*)/m)?.[1] ?? ""
  const pr = trigger.match(/^([ \t]+)pull_request:[^\n]*\n((?:\1[ \t]+.*\n)*)/m)
  if (!pr) return false
  const branches = pr[2].match(/branches:\s*\[([^\]]*)\]/)?.[1] ?? pr[2].match(/branches:\s*\n((?:\s+-\s*.*\n)*)/)?.[1]
  return branches === undefined || /\bmain\b/.test(branches)
}
const runsNpmTest = text => /^\s*(?:-\s*)?run:\s*npm (?:run )?test\s*$/m.test(text)

test("a workflow runs npm test on pull requests to main", () => {
  const found = workflows.filter(w => runsOnPullRequestToMain(w.text) && runsNpmTest(w.text))
  assert.ok(found.length > 0, `no workflow in .github/workflows runs npm test on a pull request to main (read: ${workflows.map(w => w.name).join(", ")})`)
})

test("the test job checks out without keeping the token and reads the repo only", () => {
  const w = workflows.find(w => runsOnPullRequestToMain(w.text) && runsNpmTest(w.text))
  assert.ok(w, "no test workflow to check")
  assert.match(w.text, /^permissions:\s*\n\s+contents:\s*read\s*$/m, `${w.name}: set permissions to contents: read`)
  assert.match(w.text, /persist-credentials:\s*false/, `${w.name}: check out with persist-credentials: false`)
  for (const [, ref] of w.text.matchAll(/uses:\s*[\w.-]+\/[\w.-]+@(\S+)/g)) {
    assert.match(ref, /^[0-9a-f]{40}$/, `${w.name}: pin each action to a full commit SHA, not "${ref}"`)
  }
})
