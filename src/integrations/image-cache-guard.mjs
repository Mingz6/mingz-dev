// Astro 4 writes each optimised image to its cache (node_modules/.astro/assets/) with a plain
// writeFile, and the next build copies whatever file it finds there into dist/ without checking it
// (astro/dist/assets/build/generate.js). A build killed mid-write leaves a cut image that every later
// local build ships. So a finished build lists the cache files it leaves, with their SHA-256, and
// the next build first deletes any cache file not on that list; Astro then makes it again.
// The deploy builds on a fresh runner with no cache, so this only ever acts on local builds.
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

function cacheFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)
  } catch (e) {
    if (e.code === "ENOENT") return []
    throw e
  }
}

// null when the file is gone: builds run side by side in the tests and share one cache.
function sha256(file) {
  try {
    return createHash("sha256").update(fs.readFileSync(file)).digest("hex")
  } catch (e) {
    if (e.code === "ENOENT") return null
    throw e
  }
}

export default function imageCacheGuard() {
  let assets, list
  return {
    name: "image-cache-guard",
    hooks: {
      "astro:config:done": ({ config }) => {
        const cacheDir = fileURLToPath(config.cacheDir)
        assets = path.join(cacheDir, "assets")
        list = path.join(cacheDir, "assets.sha256.json")
      },
      "astro:build:start": ({ logger }) => {
        let known = {}
        try {
          known = JSON.parse(fs.readFileSync(list, "utf8")) ?? {}
        } catch {
          // no list yet, or a cut one: trust no cache file
        }
        let dropped = 0
        for (const name of cacheFiles(assets)) {
          const file = path.join(assets, name)
          const hash = sha256(file)
          if (hash !== null && (!Object.hasOwn(known, name) || known[name] !== hash)) {
            fs.rmSync(file, { force: true })
            dropped++
          }
        }
        if (dropped) logger.info(`deleted ${dropped} cached image(s) no finished build left; they will be made again`)
      },
      "astro:build:done": ({ logger }) => {
        const known = {}
        for (const name of cacheFiles(assets)) {
          const hash = sha256(path.join(assets, name))
          if (hash !== null) known[name] = hash
        }
        // Write then rename, so a kill here leaves the old list whole.
        const tmp = `${list}.${process.pid}.tmp`
        try {
          fs.writeFileSync(tmp, JSON.stringify(known))
          fs.renameSync(tmp, list)
        } catch (e) {
          // The old list stays, so the next build trusts fewer cache files, never more.
          logger.warn(`could not save the image cache list: ${e.message}`)
        }
      },
    },
  }
}
