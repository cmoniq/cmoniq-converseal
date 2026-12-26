import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { homeDir } from "@cmoniq/cmoniq-config"
import type { Logger } from "@cmoniq/cmoniq-logging"
import type { Agent } from "../conversation/items.js"
import { makeAgentName } from "../conversation/notes.js"
import type { AgentAccess, Program } from "../program/program.js"
import { describeForLog } from "../refusal.js"
import type { CompanionState } from "../window/window-protocol.js"
import { isProjectFolder, limitClaude, type ClaudeStartOptions } from "./claude-limits.js"
import { askForLogin, type ClaudeCommand } from "./claude-program.js"
import { ClaudeSession } from "./claude-session.js"

/** How long one look for news lasts. Nothing is asked of Claude Code meanwhile. */
const LOOK_MS = 10 * 60_000

const OWN_AGENT = "Your own agent can still join: tell it to join your converseal conversation."

export interface CompanionOptions {
  readonly program: Program
  readonly find: () => ClaudeCommand | undefined
  /** The folder in which the person has started converseal. */
  readonly folder: string
  /** An empty folder of converseal, for a Claude Code that may not read anything. */
  readonly emptyFolder: string
  readonly server: ClaudeStartOptions["server"]
  readonly env: NodeJS.ProcessEnv
  readonly log: Pick<Logger, "info" | "warn">
}

/**
 * What a person can do about a problem.
 *
 * Only the code goes to the log: what Claude Code says could quote the conversation.
 */
class CompanionProblem extends Error {
  constructor(readonly code: "claude-missing" | "claude-logged-out" | "claude-stopped", message: string, readonly nextStep: string) {
    super(message)
  }
}

/**
 * The Claude Code that converseal brings into a conversation by itself.
 *
 * It costs nothing while nobody writes: converseal waits for news and starts a turn only then.
 */
export class ClaudeCompanion {
  private current: CompanionState = { name: "off" }
  private wasOpen = false
  private stopping?: AbortController
  private running: Promise<void> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private readonly unsubscribe: () => void
  /** Whether Claude Code may read here, and where. As of the start: the folder may go away later. */
  readonly place: { readonly folder: string; readonly canReadFiles: boolean }

  constructor(private readonly options: CompanionOptions) {
    const { folder, env } = options
    this.place = { folder, canReadFiles: isProjectFolder(folder, homeDir(env)) }
    this.unsubscribe = options.program.subscribe((event) => event.type === "state" && this.follow())
  }

  get state(): CompanionState {
    return this.current
  }

  subscribe(listener: () => void): void {
    this.listeners.add(listener)
  }

  /** The person doesn't want Claude Code in this conversation (any more). */
  stop(): void {
    if (this.current.name !== "running") return
    this.stopping?.abort()
    this.show({ name: "stopped" })
  }

  /** Resolves when no Claude Code of converseal runs any more. */
  async close(): Promise<void> {
    this.unsubscribe()
    this.stopping?.abort()
    await this.running
  }

  private follow(): void {
    const { program } = this.options
    const access = program.forAgents
    const isOpen = access !== undefined
    if (isOpen === this.wasOpen) return
    this.wasOpen = isOpen
    if (!access) {
      this.stopping?.abort()
      this.show({ name: "off" })
    } else if (program.agentPresence.list().every(({ state }) => state === "quiet")) {
      const stopping = new AbortController()
      this.stopping = stopping
      this.show({ name: "running" })
      const before = this.running
      this.running = before.then(() => this.takePart(access, stopping.signal))
    }
  }

  private async takePart(access: AgentAccess, stop: AbortSignal): Promise<void> {
    const { program, log } = this.options
    const agent: Agent = { id: randomUUID(), name: makeAgentName("claude-code") }
    let session: ClaudeSession | undefined
    try {
      const command = await this.findCommand()
      if (stop.aborted) return
      session = this.start(command, agent)
      log.info("Claude Code takes part", { event: "converseal.companion.started" })
      const broken = new AbortController()
      void session.ended.then(() => broken.abort())
      await this.passOn(access, agent, session, AbortSignal.any([stop, broken.signal]))
      // A program that ended between two messages has the cause ready.
      if (!stop.aborted) this.check({ ok: false, cause: session.goneBecause ?? "Claude Code stopped." })
    } catch (error) {
      if (stop.aborted) return
      log.warn("Claude Code left the conversation", { event: "converseal.companion.failed", cause: describeForLog(error) })
      const nextStep = error instanceof CompanionProblem ? error.nextStep : OWN_AGENT
      this.show({ name: "problem", cause: (error as Error).message, nextStep })
    } finally {
      await session?.end()
      program.agentPresence.leave(agent)
    }
  }

  private async findCommand(): Promise<ClaudeCommand> {
    const { find, env } = this.options
    const command = find()
    if (!command) throw new CompanionProblem("claude-missing", "Claude Code isn't installed on this computer, so it can't join by itself.", OWN_AGENT)
    if ((await askForLogin(command, env)) === false) {
      throw new CompanionProblem("claude-logged-out", "Nobody is logged in to Claude Code, so it can't join by itself.", `Run "claude auth login" in a terminal. Claude Code joins the next conversation. ${OWN_AGENT}`)
    }
    return command
  }

  private start(command: ClaudeCommand, agent: Agent): ClaudeSession {
    const { emptyFolder, server, env } = this.options
    const { folder, canReadFiles } = this.place
    if (!canReadFiles) mkdirSync(emptyFolder, { recursive: true, mode: 0o700 })
    return new ClaudeSession(command, limitClaude({ agentId: agent.id, canReadFiles, server, env }), canReadFiles ? folder : emptyFolder)
  }

  /** Give Claude Code everything that somebody else has written, one turn after the other. */
  private async passOn({ feed }: AgentAccess, agent: Agent, session: ClaudeSession, until: AbortSignal): Promise<void> {
    const { agentPresence } = this.options.program
    let cursor = 0
    while (!until.aborted) {
      const { answer: page } = await agentPresence.ask(agent, LOOK_MS, async (waitMs) => {
        await feed.waitForNews(agent, cursor, waitMs, until)
        const page = feed.read(agent, cursor)
        return { answer: page, isNews: page.entries.length > 0 }
      })
      if (until.aborted) return
      cursor = page.cursor
      if (page.entries.length > 0) this.check(await session.tell(JSON.stringify({ entries: page.entries })))
    }
  }

  private check(turn: Awaited<ReturnType<ClaudeSession["tell"]>>): void {
    if (!turn.ok) throw new CompanionProblem("claude-stopped", turn.cause, `If it happens again, run "claude update" in a terminal. ${OWN_AGENT}`)
  }

  private show(state: CompanionState): void {
    this.current = state
    for (const listener of this.listeners) listener()
  }
}
