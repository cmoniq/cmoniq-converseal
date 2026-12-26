import assert from "node:assert/strict"
import { createInterface } from "node:readline"
import { PassThrough } from "node:stream"
import type { TestContext } from "node:test"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { openAgentDoor } from "../src/agents/agent-door.js"
import { AgentTools } from "../src/agents/agent-tools.js"
import type { Door } from "../src/agents/door-client.js"
import { serveMcp } from "../src/agents/mcp-server.js"
import { createKey } from "../src/local-server.js"
import { meetByPhrase, type TestProgram } from "./two-programs.js"

interface Answer {
  readonly id: number
  readonly result?: Record<string, any>
  readonly error?: { readonly code: number }
}

/** An agent program that speaks to `converseal mcp` over its input and output. */
export class TestAgent {
  /** How every call ended, as the log has it. */
  readonly outcomes: string[] = []
  private readonly input = new PassThrough()
  private readonly expected = new Map<number, (answer: Answer) => void>()
  private readonly stop = new AbortController()
  private readonly served: Promise<void>
  private lastId = 0

  constructor(findDoor: () => Door | undefined) {
    const output = new PassThrough()
    createInterface({ input: output }).on("line", (line) => {
      const answer = JSON.parse(line) as Answer
      this.expected.get(answer.id)?.(answer)
    })
    const outcomeLine = (() => ({
      set: () => undefined,
      end: (outcome: string) => this.outcomes.push(outcome),
      [Symbol.dispose]: () => undefined,
    })) as unknown as Logger["outcomeLine"]
    this.served = serveMcp({ input: this.input, output, tools: new AgentTools(findDoor), version: "0.0.0", log: { outcomeLine }, stop: this.stop.signal })
  }

  ask(method: string, params: object = {}): Promise<Answer> {
    this.lastId += 1
    const id = this.lastId
    this.input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
    return new Promise((resolve) => this.expected.set(id, resolve))
  }

  introduce(name: string): Promise<Answer> {
    return this.ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name, version: "1" } })
  }

  /** Use a tool that works. */
  async use(tool: string, args: object = {}): Promise<Record<string, any>> {
    const { result } = await this.ask("tools/call", { name: tool, arguments: args })
    assert.equal(result!.isError, undefined, result!.content[0].text)
    return JSON.parse(result!.content[0].text) as Record<string, any>
  }

  /** Use a tool that says no, and return what it says. */
  async tryTo(tool: string, args: object = {}): Promise<string> {
    const { result } = await this.ask("tools/call", { name: tool, arguments: args })
    assert.equal(result!.isError, true, result!.content[0].text)
    return result!.content[0].text as string
  }

  cancelLast(): void {
    this.input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: this.lastId } })}\n`)
  }

  async leave(): Promise<void> {
    this.input.end()
    await this.served
  }
}

export interface Side extends TestProgram {
  readonly agent: TestAgent
}

/** Give the person at a program an agent. It leaves after the test. */
export async function addAgent(t: TestContext, side: TestProgram, name: string): Promise<Side> {
  const key = createKey()
  const door = await openAgentDoor(side.program, key, { warn: () => undefined })
  const agent = new TestAgent(() => ({ pid: process.pid, port: door.port, key }))
  t.after(async () => {
    await side.program.leave()
    await Promise.all([agent.leave(), door.close()])
  })
  await agent.introduce(name)
  return { ...side, agent }
}

/** Two people who are connected, each with an agent. */
export async function meetWithAgents(t: TestContext, relay: URL, folder: string): Promise<{ mine: Side; theirs: Side }> {
  const { host, guest } = await meetByPhrase(relay, folder)
  const [mine, theirs] = await Promise.all([addAgent(t, host, "claude-code"), addAgent(t, guest, "codex-mcp-client")])
  return { mine, theirs }
}
