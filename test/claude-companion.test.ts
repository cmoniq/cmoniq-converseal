import assert from "node:assert/strict"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs"
import { join, parse } from "node:path"
import { after, before, test, type TestContext } from "node:test"
import { fileURLToPath } from "node:url"
import type { CompanionOptions } from "../src/companion/claude-companion.js"
import { AgentTools } from "../src/agents/agent-tools.js"
import { readDoorFile } from "../src/agents/door-client.js"
import { isProjectFolder } from "../src/companion/claude-limits.js"
import type { Item } from "../src/conversation/items.js"
import type { WindowState } from "../src/window/window-protocol.js"
import { makePlaces, runConverseal, type RunningProgram } from "./running-program.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { StandInWindow } from "./stand-in-window.js"
import { makeTestFolder, until } from "./two-programs.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const FAKE = fileURLToPath(new URL("../../test/fake-claude.mjs", import.meta.url))
const folder = makeTestFolder()
let relay: StandInRelay

before(async () => void (relay = await startStandInRelay()))
after(() => relay.close())

/** What all programs of this file have written to their logs. */
const logged: string[] = []
const note = (...words: unknown[]): void => void logged.push(JSON.stringify(words))

interface Person {
  readonly program: RunningProgram
  readonly window: StandInWindow
  /** How Claude Code was started, once per start. */
  starts(): { words: string[]; folder: string; pid: number }[]
  readonly startFolder: string
}

interface Special {
  readonly mode?: string
  readonly inHome?: boolean
  readonly isMissing?: boolean
}

async function sitDown(t: TestContext, { mode = "", inHome = false, isMissing = false }: Special = {}): Promise<Person> {
  const places = makePlaces(folder)
  const home = join(places.filesFolder, "..", "..", "..")
  const project = mkdtempSync(join(folder, "project-"))
  const notes = join(project, "..", `notes-${project.split("-").at(-1)}`)
  const env = { ...process.env, HOME: home, XDG_STATE_HOME: join(home, "state"), FAKE_CLAUDE: mode, FAKE_CLAUDE_NOTES: notes }
  const claude: Pick<CompanionOptions, "find" | "folder" | "server" | "env"> = {
    find: () => (isMissing ? undefined : [process.execPath, FAKE]),
    folder: inHome ? home : project,
    server: { command: process.execPath, args: [CLI, "mcp"] },
    env,
  }
  const program = await runConverseal(t, relay.address, places, { claude, log: { info: note, warn: note } })
  const window = await StandInWindow.open(program.address)
  // What stands after the last line end is still being written.
  const starts = (): ReturnType<Person["starts"]> => (existsSync(notes) ? readFileSync(notes, "utf8").split("\n").slice(0, -1).map((line) => JSON.parse(line) as ReturnType<Person["starts"]>[number]) : [])
  return { program, window, starts, startFolder: claude.folder }
}

const stateOf = ({ window }: Person): WindowState => window.state
const textsIn = ({ window }: Person): string[] => window.items.flatMap((item: Item) => (item.kind === "message" ? [item.text] : []))

async function connect(host: Person, guest: Person): Promise<void> {
  await host.window.call("POST /api/start")
  await until(() => stateOf(host).phase.name === "waiting")
  const { phrase } = stateOf(host).phase as { phrase: string }
  await guest.window.call("POST /api/join", JSON.stringify({ phrase }))
  await until(() => stateOf(host).phase.name === "open" && stateOf(guest).phase.name === "open")
}

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test("Claude Code joins by itself, hears what others write, and is gone after the conversation", async (t) => {
  const [me, friend] = await Promise.all([sitDown(t), sitDown(t, { isMissing: true })])
  await connect(me, friend)
  await until(() => stateOf(friend).agents.some(({ side, name }) => side === "friend" && name === "Claude Code"))
  await friend.window.call("POST /api/say", JSON.stringify({ text: "the build fails" }))
  await until(() => textsIn(me).includes("the friend: the build fails"))
  await me.window.call("POST /api/files?name=error.log", "ERROR")
  await until(() => textsIn(friend).includes("your user: error.log"))
  assert.equal(textsIn(me).length, 3, "it doesn't answer itself")
  const [start, ...more] = me.starts()
  assert.equal(more.length, 0)
  assert.equal(start!.folder, me.startFolder)
  await me.window.call("POST /api/leave")
  await until(() => !isAlive(start!.pid))
})

test("Claude Code gets four tools and reading, no secrets, no questions and no memory", async (t) => {
  const [me, friend] = await Promise.all([sitDown(t), sitDown(t, { isMissing: true })])
  await connect(me, friend)
  await until(() => me.starts().length === 1)
  const { words } = me.starts()[0]!
  const valueOf = (option: string): string => words[words.indexOf(option) + 1]!
  for (const option of ["--restricted", "--strict-mcp-config", "--no-session-persistence"]) assert.ok(words.includes(option), option)
  assert.equal(valueOf("--permission-prompts"), "none")
  assert.equal(valueOf("--tools"), "Read,Grep,Glob")
  const own = ["read_conversation", "wait_for_message", "send_message", "offer_file"].map((name) => `mcp__converseal__${name}`)
  assert.deepEqual(valueOf("--allowedTools").split(","), ["Read", "Grep", "Glob", ...own])
  const { permissions } = JSON.parse(valueOf("--settings")) as { permissions: { deny: string[] } }
  for (const name of [".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.ppk", "id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*", ".ssh/**"]) {
    for (const tool of ["Read", "Grep", "Glob"]) {
      assert.ok(permissions.deny.includes(`${tool}(//**/${name})`), `${tool}(//**/${name})`)
    }
  }
})

test("an agent of the person that is there already keeps Claude Code away", async (t) => {
  const [me, friend] = await Promise.all([sitDown(t), sitDown(t)])
  const own = new AgentTools(() => readDoorFile(me.program.places.doorFile))
  own.nameAgent("codex")
  const waiting = own.call("wait_for_message", {}, new AbortController().signal)
  await until(() => stateOf(me).agents.some(({ name }) => name === "Codex"))
  await connect(me, friend)
  await waiting
  // The friend's Claude Code has started, so the other one would have, too.
  await until(() => friend.starts().length === 1)
  assert.equal(me.starts().length, 0)
  assert.equal(stateOf(me).companion.name, "off")
})

test("a click sends Claude Code away, and the conversation stays open (WF-CVS-02)", async (t) => {
  const [me, friend] = await Promise.all([sitDown(t), sitDown(t)])
  await connect(me, friend)
  await until(() => me.starts().length === 1 && friend.starts().length === 1)
  await me.window.call("POST /api/stop-claude")
  await until(() => !isAlive(me.starts()[0]!.pid) && stateOf(me).agents.every(({ side }) => side === "friend"))
  assert.equal(stateOf(me).companion.name, "stopped")
  assert.equal(stateOf(me).phase.name, "open")
  await friend.window.call("POST /api/say", JSON.stringify({ text: "still there?" }))
  await until(() => textsIn(me).includes("your user: still there?"))
  assert.equal(me.starts().length, 1)
})

test("in the home folder, Claude Code gets no files, and the window can say why", async (t) => {
  const [me, friend] = await Promise.all([sitDown(t, { inHome: true }), sitDown(t, { isMissing: true })])
  assert.equal(stateOf(me).companion.canReadFiles, false)
  await connect(me, friend)
  await until(() => me.starts().length === 1)
  const { words, folder: where } = me.starts()[0]!
  assert.equal(words[words.indexOf("--tools") + 1], "")
  assert.doesNotMatch(words[words.indexOf("--allowedTools") + 1]!, /Read|Grep|Glob/)
  assert.notEqual(where, me.startFolder)
  assert.deepEqual(readdirSync(where), [])
})

test("only a folder that doesn't hold the home folder is a project folder", () => {
  const home = mkdtempSync(join(folder, "somebody-"))
  const beside = `${home}-project`
  const [inside, hidden] = [join(home, "project"), join(home, "..project")]
  for (const path of [beside, inside, hidden]) mkdirSync(path)
  assert.deepEqual([home, folder, parse(home).root, join(home, "missing"), inside, hidden, beside].map((path) => isProjectFolder(path, home)), [false, false, false, false, true, true, true])
})

test("whatever is wrong with Claude Code, the conversation goes on and the person learns the next step", async (t) => {
  const cases: [Special, RegExp, RegExp][] = [
    [{ isMissing: true }, /isn't installed/, /tell it to join/],
    [{ mode: "logged-out" }, /Nobody is logged in/, /claude auth login/],
    [{ mode: "crash" }, /stopped unexpectedly \(exit code 7\)/, /claude update/],
    [{ mode: "error" }, /Claude Code says: You've hit your limit/, /tell it to join/],
  ]
  await Promise.all(
    cases.map(async ([special, cause, nextStep]) => {
      const [me, friend] = await Promise.all([sitDown(t, special), sitDown(t, { isMissing: true })])
      await connect(me, friend)
      await friend.window.call("POST /api/say", JSON.stringify({ text: "hello" }))
      await until(() => stateOf(me).companion.name === "problem")
      const { companion } = stateOf(me) as { companion: { cause: string; nextStep: string } }
      assert.match(companion.cause, cause)
      assert.match(companion.nextStep, nextStep)
      await me.window.call("POST /api/say", JSON.stringify({ text: "goes on" }))
      await until(() => textsIn(friend).includes("goes on"))
    }),
  )
  assert.ok(logged.some((line) => line.includes("claude-stopped")))
  assert.ok(logged.every((line) => !line.includes("hit your limit")), "what Claude Code says could quote a message")
})
