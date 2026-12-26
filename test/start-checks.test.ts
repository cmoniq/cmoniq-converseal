import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { fileURLToPath } from "node:url"
import { StartChecks } from "../src/start-checks.js"
import type { AgentProgram, StartCheck } from "../src/window/window-protocol.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"

const FAKE = fileURLToPath(new URL("../../test/fake-claude.mjs", import.meta.url))
let relay: StandInRelay
before(async () => void (relay = await startStandInRelay()))
after(() => relay.close())

async function look(address: URL, programs: readonly AgentProgram[], mode: string | undefined): Promise<readonly StartCheck[]> {
  let hasLooked = false
  const checks = new StartChecks({
    relay: address,
    agentPrograms: { list: () => (hasLooked ? programs : []), lookAgain: () => void (hasLooked = true) },
    findClaude: () => (mode === undefined ? undefined : [process.execPath, FAKE]),
    env: { ...process.env, FAKE_CLAUDE: mode },
    onChange: () => undefined,
  })
  assert.deepEqual(checks.list().map(({ state }) => state === "checking"), [true, false, true])
  await checks.run()
  return checks.list()
}

test("nothing is reported when everything is ready", async () => {
  const checks = await look(relay.address, [{ name: "Codex", state: "ready" }], "")
  assert.deepEqual(checks, ["relay", "permissions", "claude"].map((name) => ({ name, state: "ok" })))
})

test("every failed check names its next step", async () => {
  // Nothing listens on this port.
  const nobody = new URL("ws://127.0.0.1:9")
  const checks = await look(nobody, [{ name: "Codex", state: "not-allowed" }, { name: "Claude Code", state: "ready" }], "logged-out")
  const steps = checks.map((check) => (check.state === "problem" ? `${check.cause} ${check.nextStep}` : check.state))
  assert.match(steps[0]!, /relay 127\.0\.0\.1:9 doesn't answer\. Check your internet connection/)
  assert.match(steps[1]!, /^Codex can't use the four tools yet, .* Click the set-up button above\.$/)
  assert.match(steps[2]!, /Run "claude auth login"/)
  const [, , missing] = await look(relay.address, [], undefined)
  assert.match((missing as { nextStep: string }).nextStep, /Install Claude Code/)
})
