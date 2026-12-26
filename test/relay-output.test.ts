import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { makeTestFolder } from "./two-programs.js"

const SCRIPT = fileURLToPath(new URL("../../scripts/write_relay_output.mjs", import.meta.url))
const folder = makeTestFolder()

/** Write the relay for Cloudflare, but into a folder of this test. */
function writeRelay(...options: string[]): { status: number | null; stderr: string; worker: string } {
  const out = mkdtempSync(join(folder, "relay-"))
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, "--out", out, ...options], { encoding: "utf8" })
  return { status, stderr, worker: join(out, "workers", "default") }
}

const readConfig = (worker: string): Record<string, unknown> => JSON.parse(readFileSync(join(worker, "worker.config.json"), "utf8"))

test("the relay for Cloudflare is complete, answers where converseal looks for it, and logs nothing", async () => {
  const { status, stderr, worker } = writeRelay()
  assert.equal(status, 0, stderr)
  const { domains, workersDev, observability, manifest } = readConfig(worker)
  assert.deepEqual({ domains, workersDev, observability }, { domains: ["converseal.cmoniq.eu"], workersDev: false, observability: { enabled: false } })
  const { mainModule, modules } = manifest as { mainModule: string; modules: object }
  assert.deepEqual(readdirSync(join(worker, "bundle")).sort(), Object.keys(modules).sort())
  // This fails when a module uses something that is not in the output.
  const relay = await import(pathToFileURL(join(worker, "bundle", mainModule)).href)
  assert.deepEqual([typeof relay.default.fetch, typeof relay.Room], ["function", "function"])
})

test("a relay of one's own gets the address that was asked for, and only one", () => {
  const own = readConfig(writeRelay("--domain", "relay.example.org").worker)
  assert.deepEqual([own.domains, own.workersDev], [["relay.example.org"], false])
  const free = readConfig(writeRelay("--workers-dev").worker)
  assert.deepEqual([free.domains, free.workersDev], [undefined, true])
  const both = writeRelay("--domain", "relay.example.org", "--workers-dev")
  assert.equal(both.status, 2)
  assert.match(both.stderr, /^REFUSED: a relay has one address\.\n {2}Both --domain relay\.example\.org and --workers-dev were given\.\n {2}Way out: leave one of them out\./)
})
