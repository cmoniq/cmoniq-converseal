import assert from "node:assert/strict"
import { test, type TestContext } from "node:test"
import { AgentPresence, LISTENING_AFTER_ASKING_MS, STOP_ASKING_AFTER_MS, WORKING_AFTER_NEWS_MS, type Found } from "../src/agents/agent-presence.js"
import { claude } from "./two-programs.js"

const MINUTE = 60_000

/** An agent under a clock that only the test moves. */
class WatchedAgent {
  /** What the windows were told, one entry per change. */
  readonly shown: string[] = []
  private readonly presence = new AgentPresence(() => this.shown.push(this.state))

  constructor(private readonly t: TestContext) {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 })
  }

  get state(): string {
    return this.presence.list().map(({ name, state }) => `${name} ${state}`).join(", ") || "nobody"
  }

  pass(milliseconds: number): void {
    this.t.mock.timers.tick(milliseconds)
  }

  write(): void {
    this.presence.wrote(claude)
  }

  /** Ask for news, let the time pass, and learn whether the agent has to stop. */
  async ask({ forMs = 0, news = false } = {}): Promise<boolean> {
    let answer = (): void => undefined
    const asked = this.presence.ask(claude, forMs, (waitMs) => {
      this.allowedToWait = waitMs
      return new Promise<Found<undefined>>((resolve) => (answer = () => resolve({ answer: undefined, isNews: news })))
    })
    this.pass(Math.min(forMs, this.allowedToWait))
    answer()
    return (await asked).shouldStop
  }

  /** How long the last question was allowed to wait. */
  allowedToWait = 0

  clear(): void {
    this.presence.clear()
  }
}

test("an agent is listening while it waits and for two minutes after an empty answer, and then it is quiet", async (t) => {
  const agent = new WatchedAgent(t)
  assert.equal(agent.state, "nobody")
  await agent.ask({ forMs: 5 * MINUTE })
  assert.equal(agent.state, "Claude Code listening")
  agent.pass(LISTENING_AFTER_ASKING_MS - 1)
  assert.equal(agent.state, "Claude Code listening")
  await agent.ask()
  agent.pass(LISTENING_AFTER_ASKING_MS - 1)
  assert.equal(agent.state, "Claude Code listening", "every question counts anew")
  agent.pass(1)
  assert.equal(agent.state, "Claude Code quiet")
  assert.deepEqual(agent.shown, ["Claude Code listening", "Claude Code quiet"], "the windows hear of every change, and only of changes")
})

test("an agent is working for ten minutes after it wrote or read something new, or until it asks again", async (t) => {
  const agent = new WatchedAgent(t)
  agent.write()
  assert.equal(agent.state, "Claude Code working")
  agent.pass(WORKING_AFTER_NEWS_MS - 1)
  assert.equal(agent.state, "Claude Code working")
  agent.pass(1)
  assert.equal(agent.state, "Claude Code quiet")
  await agent.ask({ news: true })
  assert.equal(agent.state, "Claude Code working", "it has something to work on")
  await agent.ask()
  assert.equal(agent.state, "Claude Code listening")
  assert.deepEqual(agent.shown, ["Claude Code working", "Claude Code quiet", "Claude Code working", "Claude Code listening"])
  agent.clear()
  assert.equal(agent.state, "nobody")
})

test("after 30 minutes without news an agent has to stop, and again after every further 30 minutes", async (t) => {
  const agent = new WatchedAgent(t)
  assert.equal(await agent.ask(), false)
  agent.pass(STOP_ASKING_AFTER_MS - 1)
  assert.equal(await agent.ask(), false, "one millisecond too early")
  agent.pass(1)
  assert.equal(await agent.ask(), true)
  assert.equal(await agent.ask(), false, "one word is enough, and the time begins again")
  agent.pass(STOP_ASKING_AFTER_MS)
  assert.equal(await agent.ask(), true)
})

test("something new, and a message of its own, start the 30 minutes again", async (t) => {
  const agent = new WatchedAgent(t)
  for (const startAgain of [() => agent.ask({ news: true }), async () => agent.write()]) {
    await agent.ask()
    agent.pass(STOP_ASKING_AFTER_MS - 1)
    await startAgain()
    agent.pass(1)
    assert.equal(await agent.ask(), false)
  }
})

test("a long call ends when the 30 minutes are over, so the agent hears of it in time (WF-CVS-03)", async (t) => {
  const agent = new WatchedAgent(t)
  assert.equal(await agent.ask({ forMs: 25 * MINUTE }), false)
  assert.equal(agent.allowedToWait, 25 * MINUTE)
  assert.equal(await agent.ask({ forMs: 25 * MINUTE }), true)
  assert.equal(agent.allowedToWait, 5 * MINUTE)
})
