#!/usr/bin/env node
/**
 * Build the page of the window: compile its modules and put them next to its styles, its fonts and its icon.
 *
 * The page is compiled file by file, because the browser loads it file by file. The types are
 * checked by `npm run typecheck`.
 *
 * Usage: `node scripts/build_page.mjs [--update-design]`, in the folder of the package or from anywhere else.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const PACKAGE = fileURLToPath(new URL("..", import.meta.url))
const SOURCE = join(PACKAGE, "page")
const TARGET = join(PACKAGE, "dist", "page")
const DESIGN = join(PACKAGE, "..", "..", "05_documentation", "00_site", "static")

/** The copies that the public repository builds from, because it doesn't contain the design of the workspace. */
const COPIES = join(PACKAGE, "design")

/**
 * What the page takes from the design of the workspace. The icon is the approved brand mark as a tile.
 *
 * `--update-design` renews the copies. A test compares them with the originals.
 */
const DESIGN_FILES = {
  "tokens.css": join(DESIGN, "design-system", "tokens.css"),
  "core.css": join(DESIGN, "design-system", "core.css"),
  "components.css": join(DESIGN, "design-system", "components.css"),
  "converseal.css": join(DESIGN, "design-system", "projects", "converseal.css"),
  "icon.svg": join(DESIGN, "img", "brand-marks", "boxed", "converseal.svg"),
}

const { config } = ts.readConfigFile(join(PACKAGE, "tsconfig.page.json"), (path) => readFileSync(path, "utf8"))
const { compilerOptions } = config

/** Modules of the program that the page runs, too. They use nothing of Node.js. */
const SHARED_MODULES = ["invitation.ts", "phrase-words.ts", "refusal.ts"]

/** The finished page is one flat folder, so a module of the program lies next to those of the page. */
function compile(path) {
  const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions, fileName: basename(path) })
  return outputText.replaceAll('from "../src/', 'from "./')
}

/** The name and the content of every file of the finished page. */
const files = new Map()
for (const name of readdirSync(SOURCE)) {
  const path = join(SOURCE, name)
  if (name.endsWith(".ts")) files.set(name.replace(/\.ts$/, ".js"), compile(path))
  else files.set(name, readFileSync(path))
}
for (const name of SHARED_MODULES) files.set(name.replace(/\.ts$/, ".js"), compile(join(PACKAGE, "src", name)))
const isInWorkspace = existsSync(DESIGN)
for (const [name, path] of Object.entries(DESIGN_FILES)) {
  const content = readFileSync(isInWorkspace ? path : join(COPIES, name))
  files.set(name, content)
  if (isInWorkspace && process.argv.includes("--update-design")) {
    mkdirSync(COPIES, { recursive: true })
    writeFileSync(join(COPIES, name), content)
  }
}

mkdirSync(TARGET, { recursive: true })
for (const [name, content] of files) {
  // A running program never reads a file that is only half written.
  const unfinished = join(TARGET, `.${name}.${process.pid}`)
  writeFileSync(unfinished, content)
  renameSync(unfinished, join(TARGET, name))
}
process.stdout.write(`built ${files.size} files of the page in ${join("dist", basename(TARGET))}\n`)

const leftovers = readdirSync(TARGET).filter((name) => !files.has(name))
if (leftovers.length > 0) {
  process.stderr.write(
    `REFUSED: ${TARGET} contains files that no longer belong to the page: ${leftovers.join(", ")}.\n` +
      "  They would become part of the package.\n" +
      "  Way out: delete them and build again.\n",
  )
  process.exitCode = 1
}
