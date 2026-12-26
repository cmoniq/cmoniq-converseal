import assert from "node:assert/strict"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, test, type TestContext } from "node:test"
import { AgentTools } from "../src/agents/agent-tools.js"
import { readDoorFile, writeDoorFile } from "../src/agents/door-client.js"
import { makePlaces, runConverseal, type RunningProgram } from "./running-program.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { StandInWindow } from "./stand-in-window.js"
import { makeTestFolder, until } from "./two-programs.js"

const folder = makeTestFolder()
let relay: StandInRelay
before(async () => {
  relay = await startStandInRelay()
})
after(() => relay.close())

/** Run converseal until the test is over. */
const run = (t: TestContext, places = makePlaces(folder)): Promise<RunningProgram> => runConverseal(t, relay.address, places)

test("while converseal runs only this user can read the entrance for agents, and afterwards it is gone", async (t) => {
  const { places, lines, address, stop } = await run(t)
  if (process.platform !== "win32") assert.equal(statSync(places.doorFile).mode & 0o777, 0o600)
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/#[\w-]{22}$/)
  assert.equal(readFileSync(places.doorFile, "utf8").includes(address.split("#")[1]!), false, "agents do not find the code of the window")
  await stop()
  assert.equal(existsSync(places.doorFile), false)
  assert.deepEqual([lines[0], lines[1], lines.at(-1)], ["converseal 1.2.3", `Your window: ${address}`, "converseal has ended."])
})

test("a second start is refused and leaves the first one alone", async (t) => {
  const first = await run(t)
  await assert.rejects(run(t, first.places), /^Refusal: REFUSED: converseal is already running\.\n {2}It runs as process \d+ in another terminal\.\n {2}Way out: press Enter there/)
  assert.ok(readDoorFile(first.places.doorFile))
})

test("after a crash the next start works, and deletes what was left behind", async (t) => {
  const places = makePlaces(folder)
  writeDoorFile(places.doorFile, { pid: 1, port: 9, key: "of the crashed program" })
  mkdirSync(join(places.filesFolder, "conversation-0123456789abcdef"), { recursive: true })
  writeFileSync(join(places.filesFolder, "conversation-0123456789abcdef", "1-secret.txt"), "secret")
  const { lines } = await run(t, places)
  assert.deepEqual(readdirSync(places.filesFolder), [])
  assert.equal(lines[0], "Files that an earlier conversation left behind have been deleted.")
})

test("two people connect in their windows, the terminal says what waits, and closing one window ends it for both", async (t) => {
  const [mine, theirs] = await Promise.all([run(t), run(t)])
  const [window, friend] = await Promise.all([StandInWindow.open(mine.address), StandInWindow.open(theirs.address)])
  await window.call("POST /api/start")
  await until(() => window.phase.name === "waiting")
  const { phase } = window
  await friend.call("POST /api/join", JSON.stringify({ phrase: phase.name === "waiting" ? phase.phrase : "" }))
  await until(() => window.phase.name === "open" && friend.phase.name === "open")

  const agent = new AgentTools(() => readDoorFile(mine.places.doorFile))
  agent.nameAgent("claude-code")
  const path = join(folder, "offer.txt")
  writeFileSync(path, "offer")
  const { signal } = new AbortController()
  assert.equal((await agent.call("offer_file", { path }, signal)).isError, false)
  for (let count = 0; count < 20; count += 1) await agent.call("send_message", { text: "again" }, signal)
  // Either person can let them go on, so both of them read it.
  for (const { lines } of [mine, theirs]) await until(() => lines.includes("The agents have paused. You can let them go on in the window."))
  assert.ok(mine.lines.includes("Claude Code wants to send offer.txt. Answer in the window."))

  await friend.close()
  await theirs.ended
  await until(() => window.phase.name === "ended" && window.phase.filesDeleted === true)
  assert.deepEqual(mine.lines.at(-1), "Your friend ended the conversation.")
  for (const { places } of [mine, theirs]) assert.deepEqual(readdirSync(places.filesFolder), [], "nothing is kept")
})
