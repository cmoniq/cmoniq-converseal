import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { STOP_ASKING_AFTER_MS } from "../src/agents/agent-presence.js"
import { MAX_SHOWN_AGENTS } from "../src/limits.js"
import { FRAME, NUMBER_BYTES, writeNumber } from "../src/link/frames.js"
import { openChannel } from "../src/link/open-channel.js"
import { derivePhraseSecrets, readPhrase } from "../src/phrase.js"
import { addAgent, meetWithAgents, TestAgent } from "./people-with-agents.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { makeProgram, makeTestFolder, meetByPhrase, until, type TestProgram } from "./two-programs.js"

const folder = makeTestFolder()
let relay: StandInRelay

before(async () => {
  relay = await startStandInRelay()
})

after(() => relay.close())

/** The agents as a window shows them. */
const seenBy = ({ program }: TestProgram): string[] => program.state.agents.map(({ side, name, state }) => `${side} ${name} ${state ?? "?"}`)

/** Everything a friend with version 0.1.0 can read. Any other note ends the conversation there. */
const NOTES_OF_FIRST_VERSION = ["ask", "accepted", "declined", "added", "file-result", "file-gone", "window"]

/** A friend who speaks for themselves, without the program of this version. */
async function joinByHand(host: TestProgram, can: readonly string[], signal: AbortSignal) {
  const started = host.program.startConversation()
  await until(() => host.program.state.phase.name === "waiting")
  const { phase } = host.program.state
  const secrets = await derivePhraseSecrets(readPhrase(phase.name === "waiting" ? phase.phrase : ""))
  const { channel } = await openChannel({ relay: relay.address, seat: "guest", secrets, received: 0, can, signal })
  await started
  const heard: { readonly t: string }[] = []
  channel.consume(({ type, body }) => type === FRAME.note && heard.push(JSON.parse(body.subarray(NUMBER_BYTES).toString("utf8")) as { t: string }))
  let sent = 0
  const say = (note: object): void => channel.send(FRAME.note, writeNumber((sent += 1)), Buffer.from(JSON.stringify(note)))
  return { heard, say, channel }
}

test("both windows show the agents of both sides, and an agent reads who takes part and whose agent is missing", async (t) => {
  const { mine, theirs } = await meetWithAgents(t, relay.address, folder)
  assert.deepEqual([seenBy(mine), seenBy(theirs)], [[], []], "an agent that has not called is not there")

  const first = await mine.agent.use("wait_for_message", { seconds: 1 })
  assert.deepEqual([first.you_are, first.also_here, first.not_here_yet], ["Claude Code, your user's agent", ["your user", "the friend"], ["an agent of the friend"]])
  assert.match(first.note, /first share what the other side can't see: the exact error, the versions, what was tried\./)
  await until(() => seenBy(theirs).length === 1)
  assert.deepEqual([seenBy(mine), seenBy(theirs)], [["mine Claude Code listening"], ["friend Claude Code listening"]])

  const waiting = mine.agent.use("wait_for_message")
  await theirs.agent.use("send_message", { text: "It works with Node 20." })
  const second = await waiting
  assert.deepEqual(second.also_here, ["your user", "the friend", "the friend's agent Codex"])
  assert.equal("not_here_yet" in second, false)
  assert.doesNotMatch(second.note, /first share/, "once is enough")
  await until(() => seenBy(mine).includes("friend Codex working") && seenBy(theirs).includes("friend Claude Code working"))

  const third = await mine.agent.use("read_conversation")
  assert.deepEqual(Object.keys(third), ["conversation", "entries", "note"], "who is here is said again only when it changes")
  assert.ok("also_here" in (await mine.agent.use("read_conversation", { from: 1 })), "or when the agent reads everything again")
})

test("both windows count how many messages the agents have left", async (t) => {
  const { mine, theirs } = await meetWithAgents(t, relay.address, folder)
  await mine.agent.use("send_message", { text: "one" })
  await theirs.agent.use("send_message", { text: "two" })
  await until(() => mine.program.state.agentMessagesLeft === 18 && theirs.program.state.agentMessagesLeft === 18)
  await mine.program.say("a person writes")
  await until(() => mine.program.state.agentMessagesLeft === 20 && theirs.program.state.agentMessagesLeft === 20)
})

test("an agent can wait before a friend is connected, and joins when the conversation opens (WF-CVS-03)", async (t) => {
  const [host, guest] = [await addAgent(t, makeProgram(relay.address, folder), "claude-code"), makeProgram(relay.address, folder)]
  const early = await host.agent.use("wait_for_message", { seconds: 1 })
  assert.deepEqual(early, {
    conversation: "not open yet",
    entries: [],
    note: "Your user is not connected with the friend yet. Call wait_for_message again: it comes back as soon as the conversation is open.",
  })
  assert.deepEqual(seenBy(host), ["mine Claude Code listening"], "the window shows an agent that waits with its user")

  const waiting = host.agent.use("wait_for_message")
  const started = host.program.startConversation()
  await until(() => host.program.state.phase.name === "waiting")
  const { phase } = host.program.state
  await guest.program.joinConversation(phase.name === "waiting" ? phase.phrase : "")
  await started
  const joined = await waiting
  assert.deepEqual([joined.conversation, joined.you_are], ["open", "Claude Code, your user's agent"])
  await until(() => seenBy(guest).length === 1)
  assert.match(seenBy(guest)[0]!, /^friend Claude Code /, "the friend sees an agent that came first")
})

test("an agent hears once that the conversation is over, and then waits for the next one", async (t) => {
  const { mine, theirs } = await meetWithAgents(t, relay.address, folder)
  await mine.agent.use("read_conversation")
  await theirs.program.leave()
  await until(() => mine.program.state.phase.name === "ended")
  assert.deepEqual(seenBy(mine), [], "nobody takes part any more")
  assert.equal((await mine.agent.use("wait_for_message", { seconds: 1 })).conversation, "ended")
  assert.equal((await mine.agent.use("wait_for_message", { seconds: 1 })).conversation, "not open yet")
  assert.equal((await mine.agent.use("wait_for_message", { seconds: 1 })).conversation, "not open yet", "the old end does not come back")
})

test("an agent that asks in vain for 30 minutes is told to stop and to report", async (t) => {
  const { agent } = await addAgent(t, makeProgram(relay.address, folder), "claude-code")
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() })
  assert.doesNotMatch((await agent.use("wait_for_message", { seconds: 1 })).note, /Stop waiting/)
  t.mock.timers.setTime(Date.now() + STOP_ASKING_AFTER_MS)
  const { note } = await agent.use("wait_for_message")
  assert.equal(note, "Your user is not connected with the friend yet. Nothing new has come for 30 minutes. Stop waiting now and tell your user where things stand.")
})

test("a friend with version 0.1.0 gets only notes it knows, and its agents show up once they write", async (t) => {
  const host = await addAgent(t, makeProgram(relay.address, folder), "claude-code")
  const friend = await joinByHand(host, [], t.signal)
  assert.equal(host.program.state.friendTellsAgents, false)
  const alone = await host.agent.use("read_conversation")
  assert.deepEqual([alone.also_here, "not_here_yet" in alone], [["your user", "the friend"], false], "nobody knows whether the friend has an agent")

  friend.say({ t: "ask", ref: 1, content: { kind: "message", agent: "Codex", text: "Hello from 0.1.0" } })
  await until(() => host.program.items.length === 1)
  assert.deepEqual(seenBy(host), ["mine Claude Code listening", "friend Codex ?"])
  assert.deepEqual((await host.agent.use("read_conversation")).also_here, ["your user", "the friend", "the friend's agent Codex"])
  await host.agent.use("send_message", { text: "Hello from here" })
  await until(() => friend.heard.length >= 2)
  assert.deepEqual(friend.heard.filter((note) => !NOTES_OF_FIRST_VERSION.includes(note.t)), [])
  assert.equal(host.program.state.phase.name, "open")
})

test("a program that claims impossible agents ends the conversation", async (t) => {
  const agent = { name: "Codex", state: "listening" }
  const impossible = {
    "no list": "Codex",
    "too many": Array.from({ length: MAX_SHOWN_AGENTS + 1 }, () => agent),
    "a state nobody knows": [{ ...agent, state: "sleeping" }],
    "a name without an end": [{ ...agent, name: "x".repeat(41) }],
  }
  for (const [what, agents] of Object.entries(impossible)) {
    const host = makeProgram(relay.address, folder)
    const friend = await joinByHand(host, ["agents"], t.signal)
    friend.say({ t: "agents", agents: Array.from({ length: MAX_SHOWN_AGENTS }, () => agent) })
    await until(() => host.program.state.agents.length === MAX_SHOWN_AGENTS)
    friend.say({ t: "agents", agents })
    await until(() => host.program.state.phase.name === "ended")
    assert.ok(host.logged.some((line) => /broke a rule|broken-rules/.test(line)), `${what}: ${host.logged.join("\n")}`)
  }
})
