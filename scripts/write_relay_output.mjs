#!/usr/bin/env node
/**
 * Write the relay in the form that `cf deploy --prebuilt` takes: Cloudflare's Build Output, v1.
 *
 * It only writes files. Nothing reaches Cloudflare before somebody runs `cf deploy`.
 *
 * Usage, after a build: `node scripts/write_relay_output.mjs [--domain <name> | --workers-dev] [--out <folder>]`
 *
 * - `--domain`: the relay answers at this name, in a zone of the Cloudflare account. Without it,
 *   the name is the one that converseal uses when nothing else is said.
 * - `--workers-dev`: the relay answers at the free workers.dev address of the account instead.
 * - `--out`: the folder of the output. Without it, the place where `cf deploy` looks.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { DEFAULT_RELAY } from "../dist/src/settings.js"

const PACKAGE = fileURLToPath(new URL("..", import.meta.url))
const RELAY = join(PACKAGE, "dist", "src", "relay")
const WORKER_NAME = "converseal-relay"

/**
 * How often one address may join within a minute.
 *
 * After a break a program tries to come back once a second, and two people may share an address.
 */
const JOINS_PER_MINUTE = 120

const { values: options } = parseArgs({
  options: { domain: { type: "string" }, "workers-dev": { type: "boolean" }, out: { type: "string" } },
})
if (options.domain !== undefined && options["workers-dev"]) {
  process.stderr.write(
    "REFUSED: a relay has one address.\n" +
      `  Both --domain ${options.domain} and --workers-dev were given.\n` +
      "  Way out: leave one of them out.\n",
  )
  process.exit(2)
}

const domain = options.domain ?? new URL(DEFAULT_RELAY).hostname
const address = options["workers-dev"] ? { workersDev: true } : { workersDev: false, domains: [domain] }
const output = options.out ?? join(PACKAGE, ".cloudflare", "output", "v1")
const worker = join(output, "workers", "default")
const bundle = join(worker, "bundle")
const modules = readdirSync(RELAY).filter((name) => name.endsWith(".js"))
const { version } = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8"))

const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

mkdirSync(bundle, { recursive: true })
for (const name of modules) copyFileSync(join(RELAY, name), join(bundle, name))
writeJson(join(output, "config.json"), { producer: { name: WORKER_NAME, version }, buildContext: { isPreview: false } })
writeJson(join(worker, "worker.config.json"), {
  name: WORKER_NAME,
  compatibilityDate: "2026-12-01",
  ...address,
  // The address of a room is in every request. The relay promises to keep nothing, so nothing is logged.
  observability: { enabled: false },
  exports: { Room: { type: "durable-object", storage: "sqlite" } },
  env: {
    ROOM: { type: "durable-object", worker: WORKER_NAME, exportName: "Room" },
    JOIN_LIMIT: { type: "rate-limit", namespace: "1001", simple: { limit: JOINS_PER_MINUTE, period: 60 } },
  },
  manifest: { type: "complete", mainModule: "relay.js", modules: Object.fromEntries(modules.map((name) => [name, { type: "esm" }])) },
})
process.stdout.write(`wrote the relay for ${options["workers-dev"] ? "a workers.dev address" : domain} to ${output}\n`)
