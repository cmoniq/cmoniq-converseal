import { setTimeout as sleep } from "node:timers/promises"
import { randomBytes } from "node:crypto"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { AgentFeed } from "../agents/agent-feed.js"
import type { AgentPresence } from "../agents/agent-presence.js"
import { Conversation, type Outcome } from "../conversation/conversation.js"
import type { Agent, Item } from "../conversation/items.js"
import { KNOWS_AGENTS_NOTE } from "../conversation/notes.js"
import { SessionFiles } from "../conversation/session-files.js"
import { WaitingFiles, type WaitingFile } from "../conversation/waiting-files.js"
import { openChannel, OtherVersionError, type OpenChannel } from "../link/open-channel.js"
import { SteadyLink, type LinkEnd, type LinkTiming } from "../link/steady-link.js"
import { MAX_AGENT_MESSAGES_IN_A_ROW } from "../limits.js"
import { createPhrase, derivePhraseSecrets, readPhrase, type RoomSecrets } from "../phrase.js"
import { describeForLog, Refusal } from "../refusal.js"
import type { Seat } from "../relay/relay-protocol.js"
import { describeEnd, describeProblem } from "./describe-problem.js"
import type { Phase } from "./phase.js"
import type { ShownAgent } from "./shown-agent.js"
import { WhoIsHere, type Company } from "./who-is-here.js"

/** How often a host whose connection to the relay breaks tries to go on waiting. */
const MAX_WAITING_FAILURES = 10
const RETRY_WAITING_AFTER_MS = 1_000

/** A moving file is reported whenever another 2 % of it has arrived. */
const PROGRESS_STEPS = 50

/** What the windows are told about the program, whenever something of it changes. */
export interface ProgramState {
  readonly phase: Phase
  /** The files of agents that wait for a click. */
  readonly waitingFiles: readonly WaitingFile[]
  readonly agentsPaused: boolean
  /** How many messages the agents may still send before the pause. */
  readonly agentMessagesLeft: number
  /** The agents of both sides that take part. */
  readonly agents: readonly ShownAgent[]
  /** The friend's program says which agents are there. An older version doesn't. */
  readonly friendTellsAgents: boolean
}

export type ProgramEvent =
  | { readonly type: "state"; readonly state: ProgramState }
  | { readonly type: "item"; readonly item: Item }
  | { readonly type: "window-message"; readonly topic: string; readonly data: unknown }

export interface ProgramOptions {
  readonly relay: URL
  /** The folder in which every conversation gets its own private folder. */
  readonly filesFolder: string
  readonly log: Pick<Logger, "info" | "warn">
  readonly timing?: LinkTiming
}

/** Everything that exists only while two people are connected. */
interface ActiveConversation {
  /** Lets an agent notice that a new conversation has begun. */
  readonly id: string
  readonly link: SteadyLink
  readonly conversation: Conversation
  readonly files: SessionFiles
  readonly waitingFiles: WaitingFiles
  readonly feed: AgentFeed
  readonly startedAt: number
}

/**
 * The program behind the window.
 *
 * The window calls everything here. The agents get their own, smaller set of methods, and none
 * of those opens or ends a connection, answers for a file or ends a pause.
 */
export class Program {
  private phase: Phase = { name: "start" }
  private active?: ActiveConversation
  private attempt?: AbortController
  /** The files of the last conversation are being deleted. */
  private deletion: Promise<void> = Promise.resolve()
  private readonly who = new WhoIsHere(() => this.reportState())
  private readonly listeners = new Set<(event: ProgramEvent) => void>()
  private readonly reportedBytes = new Map<number, number>()

  constructor(private readonly options: ProgramOptions) {}

  // What the window shows

  subscribe(listener: (event: ProgramEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  get state(): ProgramState {
    return {
      phase: this.phase,
      waitingFiles: this.active?.waitingFiles.list() ?? [],
      agentsPaused: this.active?.conversation.agentsPaused ?? false,
      agentMessagesLeft: this.active?.conversation.agentMessagesLeft ?? MAX_AGENT_MESSAGES_IN_A_ROW,
      agents: this.who.list(this.items),
      friendTellsAgents: this.who.friendTells,
    }
  }

  get items(): readonly Item[] {
    return this.active?.conversation.items ?? []
  }

  // What a person does

  /** Make up a phrase and wait for the friend who enters it. */
  startConversation(): Promise<void> {
    return this.attemptTo("host", (signal) => this.waitForGuest(signal))
  }

  /** Connect to the friend who made up this phrase. */
  joinConversation(input: string): Promise<void> {
    return this.attemptTo("guest", async (signal) => this.meet("guest", await derivePhraseSecrets(readPhrase(input)), 0, signal))
  }

  /** Stop waiting, or end the conversation for both sides. Resolves when its files are gone. */
  async leave(): Promise<void> {
    if (this.attempt) {
      this.attempt.abort()
      this.attempt = undefined
      this.setPhase({ name: "start" })
    }
    await this.active?.link.end()
    await this.deletion
  }

  /** Go back to the beginning after a conversation has ended. */
  reset(): void {
    if (this.phase.name === "ended") this.setPhase({ name: "start" })
  }

  async say(text: string): Promise<Outcome> {
    return this.active?.conversation.say(text) ?? { added: false, why: "over" }
  }

  /** Send a file that the person has chosen in the window. */
  async sendChosenFile(content: AsyncIterable<Buffer>, name: string): Promise<Outcome> {
    const active = this.active
    if (!active) return { added: false, why: "over" }
    try {
      return await active.conversation.sendFile(await active.files.keep(content, name))
    } catch (error) {
      // The folder of the conversation went away while the file was being copied into it.
      if (this.active !== active) return { added: false, why: "over" }
      throw error
    }
  }

  /** Answer for a file that an agent wants to send. */
  async answerWaitingFile(id: number, send: boolean): Promise<Outcome | undefined> {
    const active = this.active
    const waiting = active?.waitingFiles.take(id)
    if (!active || !waiting) return undefined
    const { agent, file } = waiting
    if (!send) {
      active.feed.add({ kind: "answer", agentId: agent.id, fileName: file.name })
      return undefined
    }
    const outcome = await active.conversation.sendFile(file, agent)
    if (outcome.added) active.feed.add({ kind: "answer", agentId: agent.id, fileName: file.name, sentAs: outcome.number })
    else if (outcome.why !== "over") active.waitingFiles.putBack(waiting)
    return outcome
  }

  async letAgentsGoOn(): Promise<void> {
    await this.active?.conversation.letAgentsGoOn()
  }

  sendWindowMessage(topic: string, data: unknown): void {
    this.active?.conversation.sendWindowMessage(topic, data)
  }

  // What an agent does

  /** What the agents of this computer are doing. They may wait here before a friend is connected. */
  get agentPresence(): AgentPresence {
    return this.who.mine
  }

  /** Wait until a friend is connected, or the time is up. */
  waitForConversation(milliseconds: number, signal: AbortSignal): Promise<AgentAccess | undefined> {
    const until = AbortSignal.any([signal, AbortSignal.timeout(milliseconds)])
    if (this.active || until.aborted) return Promise.resolve(this.forAgents)
    return new Promise((resolve) => {
      const finish = (): void => {
        unsubscribe()
        until.removeEventListener("abort", finish)
        resolve(this.forAgents)
      }
      const unsubscribe = this.subscribe(() => this.active && finish())
      until.addEventListener("abort", finish)
    })
  }

  /** What the agents of this computer may use, or nothing while no friend is connected. */
  get forAgents(): AgentAccess | undefined {
    const active = this.active
    if (!active) return undefined
    const { id, conversation, feed, waitingFiles, link } = active
    return {
      conversationId: id,
      feed,
      isInterrupted: () => !link.isUp,
      messagesLeft: () => conversation.agentMessagesLeft,
      describeCompany: (agent) => this.who.describeFor(agent, conversation.items),
      say: (agent, text) => conversation.say(text, agent),
      offerFile: (agent, path, reason) => waitingFiles.offer(agent, path, reason),
    }
  }

  // How a conversation comes and goes

  /** Try to come into a conversation. One attempt runs at a time. */
  private async attemptTo(seat: Seat, connect: (signal: AbortSignal) => Promise<OpenChannel>): Promise<void> {
    if (this.attempt || this.active) return
    const attempt = new AbortController()
    this.attempt = attempt
    this.setPhase({ name: "connecting" })
    let first: OpenChannel | undefined
    try {
      first = await connect(attempt.signal)
      if (attempt.signal.aborted) first.channel.destroy()
      else this.open(seat, first)
    } catch (error) {
      // Without this, the friend would stay connected to somebody who is not there.
      first?.channel.destroy()
      if (attempt.signal.aborted) return
      this.attempt = undefined
      // A refusal quotes a word that the person has entered. The window shows it, and the log doesn't.
      if (!(error instanceof Refusal)) {
        this.options.log.warn("no conversation came about", { event: "converseal.conversation.failed", cause: describeForLog(error) })
      }
      this.setPhase({ name: "start", problem: describeProblem(error, this.options.relay) })
    }
  }

  private async waitForGuest(signal: AbortSignal): Promise<OpenChannel> {
    const phrase = createPhrase()
    const secrets = await derivePhraseSecrets(phrase)
    let failures = 0
    let hasWaited = false
    const onWaiting = (): void => {
      failures = 0
      hasWaited = true
      if (!signal.aborted) this.setPhase({ name: "waiting", phrase })
    }
    for (;;) {
      try {
        return await this.meet("host", secrets, 0, signal, onWaiting)
      } catch (error) {
        failures += 1
        if (signal.aborted || !hasWaited || error instanceof OtherVersionError || failures > MAX_WAITING_FAILURES) throw error
        // The friend's attempt broke off, or the relay was away for a moment: the phrase stays good.
        await sleep(RETRY_WAITING_AFTER_MS, undefined, { signal })
      }
    }
  }

  private meet(seat: Seat, secrets: RoomSecrets, received: number, signal: AbortSignal, onWaiting?: () => void): Promise<OpenChannel> {
    return openChannel({ relay: this.options.relay, seat, secrets, received, signal, onWaiting, can: [KNOWS_AGENTS_NOTE] })
  }

  private open(seat: Seat, first: OpenChannel): void {
    this.attempt = undefined
    const files = SessionFiles.create(this.options.filesFolder)
    const feed = new AgentFeed()
    const link = new SteadyLink({
      reopen: (secrets, received, signal) => this.meet(seat, secrets, received, signal),
      handlers: {
        onNote: (note) => conversation.receiveNote(note),
        onFileData: (number, piece) => conversation.receiveFileData(number, piece),
        onInterrupted: () => this.setPhase({ name: "open", interrupted: true }),
        onRestored: () => this.setPhase({ name: "open", interrupted: false }),
        onEnded: (reason, cause) => this.finish(reason, cause),
      },
      timing: this.options.timing,
    })
    const conversation = new Conversation(seat, {
      link,
      files,
      onItem: (item) => this.reportItem(item),
      onFriendAgents: (agents) => this.who.takeInFriends(agents),
      onWindowMessage: (topic, data) => this.emit({ type: "window-message", topic, data }),
    })
    const waitingFiles = new WaitingFiles(files, () => this.reportState())
    this.active = { id: randomBytes(4).toString("hex"), link, conversation, files, waitingFiles, feed, startedAt: Date.now() }
    this.options.log.info("a conversation began", { event: "converseal.conversation.opened", seat, relay: this.options.relay.host })
    this.setPhase({ name: "open", interrupted: false })
    link.start(first)
    this.who.begin(first.greeting.can.includes(KNOWS_AGENTS_NOTE) ? (agents) => conversation.tellAgents(agents) : undefined)
    this.reportState()
  }

  private finish(reason: LinkEnd, cause?: unknown): void {
    const active = this.active
    if (!active) return
    if (cause !== undefined) {
      this.options.log.warn("the other side broke a rule", { event: "converseal.conversation.broken", cause: describeForLog(cause) })
    }
    this.active = undefined
    this.reportedBytes.clear()
    active.conversation.close()
    active.feed.close()
    this.who.end()
    const { items } = active.conversation
    this.options.log.info("a conversation ended", {
      event: "converseal.conversation.ended",
      reason,
      duration_ms: Date.now() - active.startedAt,
      messages: items.filter(({ kind }) => kind === "message").length,
      files: items.filter(({ kind }) => kind === "file").length,
    })
    // The windows empty at once. They do not wait for the deletion.
    const ended: Phase = { name: "ended", because: describeEnd(reason) }
    this.setPhase(ended)
    this.deletion = this.deleteFiles(active.files, ended)
  }

  private async deleteFiles(files: SessionFiles, ended: Phase & { name: "ended" }): Promise<void> {
    let filesDeleted = true
    try {
      await files.delete()
    } catch (error) {
      // Windows keeps a file that another program still has open. The next start deletes it.
      filesDeleted = false
      this.options.log.warn("files of the conversation could not be deleted yet", {
        event: "converseal.files.kept",
        cause: describeForLog(error),
      })
    }
    // The person may have gone on to the next conversation already.
    if (this.phase === ended) this.setPhase({ ...ended, filesDeleted })
  }

  // How the windows and the agents hear of it

  private setPhase(phase: Phase): void {
    this.phase = phase
    this.reportState()
  }

  private reportState(): void {
    this.emit({ type: "state", state: this.state })
  }

  private reportItem(item: Item): void {
    if (item.kind === "file" && item.file.state === "moving") {
      const { movedBytes, size } = item.file
      if (movedBytes - (this.reportedBytes.get(item.number) ?? 0) < size / PROGRESS_STEPS && movedBytes > 0) return
      this.reportedBytes.set(item.number, movedBytes)
    } else {
      // Agents hear of a file when it is there, not while it is on its way.
      this.active?.feed.add({ kind: "item", item })
    }
    this.emit({ type: "item", item })
    if (item.kind !== "file") this.reportState()
  }

  private emit(event: ProgramEvent): void {
    for (const listener of this.listeners) listener(event)
  }
}

/** The part of the program that agents can reach. */
export interface AgentAccess {
  readonly conversationId: string
  readonly feed: AgentFeed
  isInterrupted(): boolean
  messagesLeft(): number
  describeCompany(agent: Agent): Company
  say(agent: Agent, text: string): Promise<Outcome>
  offerFile(agent: Agent, path: string, reason?: string): Promise<WaitingFile>
}
