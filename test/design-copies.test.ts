import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const PACKAGE = fileURLToPath(new URL("../../", import.meta.url))
const DESIGN = join(PACKAGE, "..", "..", "05_documentation", "00_site", "static")

test("the copies of the design files are the same as the originals", { skip: existsSync(DESIGN) ? false : "the originals are not in the public repository" }, () => {
  const copies = readdirSync(join(PACKAGE, "design"))
  assert.deepEqual(copies.sort(), ["components.css", "converseal.css", "core.css", "icon.svg", "tokens.css"])
  for (const name of copies) {
    const original =
      name === "icon.svg"
        ? join("img", "brand-marks", "boxed", "converseal.svg")
        : name === "converseal.css"
          ? join("design-system", "projects", "converseal.css")
          : join("design-system", name)
    const isSame = readFileSync(join(PACKAGE, "design", name)).equals(readFileSync(join(DESIGN, original)))
    assert.ok(isSame, `design/${name} is outdated. Way out: npm run design:update --workspace @cmoniq/cmoniq-converseal`)
  }
})
