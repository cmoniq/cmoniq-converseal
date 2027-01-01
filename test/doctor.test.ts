import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import { runDoctor } from "../src/doctor.js"
import { runCli } from "../src/run-cli.js"
import { StartChecks } from "../src/start-checks.js"
import type { AgentProgram } from "../src/window/window-protocol.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { makeTestFolder } from "./two-programs.js"

const FAKE = fileURLToPath(new URL("../../test/fake-claude.mjs", import.meta.url))
const NOBODY = new URL("ws://127.0.0.1:9")
const folder = makeTestFolder()
let relay: StandInRelay
before(async () => void (relay = await startStandInRelay()))
after(() => relay.close())

async function examine(address: URL, program: AgentProgram, mode: string, asJson: boolean): Promise<{ code: number; text: string }> {
  const isolatedConfig = mkdtempSync(join(folder, "cfg-"))
  const env = { ...process.env, FAKE_CLAUDE: mode, XDG_CONFIG_HOME: isolatedConfig, CMONIQ_MAP_FILE: join(isolatedConfig, "cmoniq", "map.json"), CMONIQ_TOOLS_FILE: join(isolatedConfig, "cmoniq", "cmoniq-tools.json") }
  const checks = new StartChecks({
    relay: address,
    agentPrograms: { list: () => [program], lookAgain: () => undefined },
    findClaude: () => [process.execPath, FAKE],
    env,
    onChange: () => undefined,
  })
  const lines: string[] = []
  const code = await runDoctor({ checks, version: "1.2.3", relay: address, asJson, print: (text) => void lines.push(text), env })
  return { code, text: lines.join("\n") }
}

test("doctor says that everything is ready", async () => {
  const { code, text } = await examine(relay.address, { name: "Codex", state: "ready" }, "", false)
  assert.equal(text, "converseal 1.2.3\nOK       Relay\nOK       Permissions of your agent programs\nOK       Claude Code")
  assert.equal(code, 0)
})

test("doctor names every problem with a way out that works in a terminal (WF-CVS-01)", async () => {
  const { code, text } = await examine(NOBODY, { name: "Codex", state: "not-set-up" }, "logged-out", false)
  assert.equal(code, 1)
  assert.match(text, /PROBLEM {2}Relay: The relay 127\.0\.0\.1:9 doesn't answer\.\n +Way out: Check your internet connection\./)
  assert.match(text, /Codex can't use the four tools yet.*\n +Way out: Run "converseal init"/)
  assert.match(text, /Way out: Run "claude auth login"/)
  assert.doesNotMatch(text, /button/)
})

test("doctor --json gives scripts the same answer", async () => {
  const ready = await examine(relay.address, { name: "Codex", state: "ready" }, "", true)
  assert.deepEqual(JSON.parse(ready.text), {
    ok: true, version: "1.2.3", relay: relay.address.href,
    checks: ["relay", "permissions", "claude"].map((name) => ({ name, state: "ok" })),
    connections: { results: [], otherUnownedCount: 0 },
  })
  const broken = await examine(NOBODY, { name: "Codex", state: "ready" }, "", true)
  const { ok, checks } = JSON.parse(broken.text)
  assert.deepEqual([broken.code, ok, checks[0].state, checks[1].state], [1, false, "problem", "ok"])
})

test("the command doctor runs without a terminal and changes no settings", async () => {
  const home = mkdtempSync(join(folder, "home-"))
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true })
  const settings = join(home, ".claude.json")
  writeFileSync(settings, "{}")
  const env = { HOME: home, USERPROFILE: home, PATH: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_STATE_HOME: join(home, "state") }
  const [output, errors] = [new PassThrough(), new PassThrough()]
  const code = await runCli(["doctor", "--json", "--relay", relay.address.href], { env, input: new PassThrough(), output, errors, stop: new AbortController().signal })
  assert.equal(errors.read(), null)
  const { checks } = JSON.parse(String(output.read()))
  assert.equal(code, 1)
  assert.equal(checks[0].state, "ok", "the relay of the option is asked")
  assert.match(checks[1].cause, /Claude Code can't use the four tools yet/)
  assert.match(checks[2].cause, /isn't installed/)
  assert.equal(readFileSync(settings, "utf8"), "{}")
  assert.equal(existsSync(join(home, ".config")), false)
})
