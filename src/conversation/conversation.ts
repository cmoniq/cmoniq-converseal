import { createReadStream } from "node:fs"
import type { PresentAgent } from "../agents/agent-presence.js"
import type { SteadyLink } from "../link/steady-link.js"
import { MAX_AGENT_MESSAGES_IN_A_ROW, MAX_MESSAGE_CHARACTERS } from "../limits.js"
import type { Seat } from "../relay/relay-protocol.js"
import type { Agent, Author, FileItem, Item, SharedFile } from "./items.js"
import { BrokenRuleError, readNote, type Content, type DeclinedBecause, type Note } from "./notes.js"
import type { ArrivingFile, SessionFiles, StoredFile } from "./session-files.js"

/** The size of one piece of a file on its way. */
const FILE_PIECE_BYTES = 256 * 1024

/** Why something was not added to the conversation. */
export type NotAddedBecause = "empty" | "too-long" | "interrupted" | "over" | DeclinedBecause

export type Outcome = { readonly added: true; readonly number: number } | { readonly added: false; readonly why: NotAddedBecause }

export interface ConversationPorts {
  readonly link: Pick<SteadyLink, "isUp" | "sendNote" | "sendFileData">
  readonly files: Pick<SessionFiles, "receive">
  /** An item was added, or something about it changed. */
  onItem(item: Item): void
  /** The other side said which of its agents take part. */
  onFriendAgents(agents: readonly PresentAgent[]): void
  /** The other window said something to this one. */
  onWindowMessage(topic: string, data: unknown): void
}

/** What this side knows about its own item and never tells the other one. */
interface Origin {
  readonly agent?: Agent
  readonly file?: StoredFile
}

/** Something the guest asked for and the host has not answered yet. */
interface Asked {
  readonly content: Content
  readonly origin: Origin
  readonly settle: (outcome: Outcome) => void
}

/** The messages and files of two people and their agents, the same on both sides. */
export class Conversation {
  readonly items: Item[] = []
  private agentMessagesInARow = 0
  private lastRef = 0
  private readonly asked = new Map<number, Asked>()
  private readonly arriving = new Map<number, ArrivingFile>()
  private moving: Promise<void> = Promise.resolve()
  private isOver = false

  constructor(
    private readonly seat: Seat,
    private readonly ports: ConversationPorts,
  ) {}

  /** The agents have to wait until a person says something or lets them go on. */
  get agentsPaused(): boolean {
    return this.agentMessagesInARow >= MAX_AGENT_MESSAGES_IN_A_ROW
  }

  /** How many messages the agents may still send before the pause. */
  get agentMessagesLeft(): number {
    return MAX_AGENT_MESSAGES_IN_A_ROW - this.agentMessagesInARow
  }

  /** Add a message of this side. Without an agent, the person wrote it. */
  async say(text: string, agent?: Agent): Promise<Outcome> {
    if (text.trim().length === 0) return { added: false, why: "empty" }
    if (text.length > MAX_MESSAGE_CHARACTERS) return { added: false, why: "too-long" }
    return this.add({ kind: "message", agent: agent?.name, text }, { agent })
  }

  /** Add a file of this side and send it. The file must stay where it is until the end. */
  async sendFile(file: StoredFile, agent?: Agent): Promise<Outcome> {
    const { name, size, sha256 } = file
    return this.add({ kind: "file", agent: agent?.name, name, size, sha256 }, { agent, file })
  }

  /** A person lets the agents go on after the pause. */
  async letAgentsGoOn(): Promise<Outcome> {
    return this.add({ kind: "go-on" }, {})
  }

  /** Say which agents of this side take part. The other program has to know this note. */
  tellAgents(agents: readonly PresentAgent[]): void {
    this.ports.link.sendNote({ t: "agents", agents } satisfies Note)
  }

  /** Say something to the other window. Agents never see it. */
  sendWindowMessage(topic: string, data: unknown): void {
    this.ports.link.sendNote({ t: "window", topic, data } satisfies Note)
  }

  /** Answer everybody who still waits for the other side, and let go of every file that is still arriving. */
  close(): void {
    this.isOver = true
    for (const { settle } of this.asked.values()) settle({ added: false, why: "over" })
    this.asked.clear()
    for (const arriving of this.arriving.values()) arriving.abandon()
    this.arriving.clear()
  }

  private async add(content: Content, origin: Origin): Promise<Outcome> {
    if (this.isOver) return { added: false, why: "over" }
    if (!this.ports.link.isUp) return { added: false, why: "interrupted" }
    const why = this.whyNot(content)
    if (why) return { added: false, why }
    if (this.seat === "host") {
      const { number } = this.append(content, origin)
      this.ports.link.sendNote({ t: "added", number, content } satisfies Note)
      if (origin.file) this.queueFile(number, origin.file)
      return { added: true, number }
    }
    this.lastRef += 1
    const ref = this.lastRef
    return new Promise((settle) => {
      this.asked.set(ref, { content, origin, settle })
      this.ports.link.sendNote({ t: "ask", ref, content } satisfies Note)
    })
  }

  /** The rule of the pause. The host decides for both sides, because only the host sees the order. */
  private whyNot(content: Content): DeclinedBecause | undefined {
    if (content.kind === "message" && content.agent !== undefined && this.agentsPaused) return "paused"
    if (content.kind === "go-on" && !this.agentsPaused) return "not-paused"
    return undefined
  }

  /** Take in a note of the other side. Throws when it breaks a rule. */
  receiveNote(value: unknown): void {
    const note = readNote(value)
    switch (note.t) {
      case "ask":
        this.expectSeat("host", note)
        this.answer(note.ref, note.content)
        break
      case "added":
        this.expectSeat("guest", note)
        this.expectNumber(note.number)
        // Both sides count the same items, so an honest host never sends what the pause forbids.
        if (this.whyNot(note.content)) throw new BrokenRuleError("the host went around the pause of the agents")
        this.append(note.content)
        break
      case "accepted": {
        this.expectSeat("guest", note)
        this.expectNumber(note.number)
        const { content, origin, settle } = this.takeAsked(note.ref)
        this.append(content, origin)
        if (origin.file) this.queueFile(note.number, origin.file)
        settle({ added: true, number: note.number })
        break
      }
      case "declined":
        this.expectSeat("guest", note)
        this.takeAsked(note.ref).settle({ added: false, why: note.why })
        break
      case "file-result":
        this.finishSending(note.number, note.complete)
        break
      case "file-gone":
        this.stopReceiving(note.number)
        break
      case "agents":
        this.ports.onFriendAgents(note.agents)
        break
      case "window":
        this.ports.onWindowMessage(note.topic, note.data)
        break
    }
  }

  /** Take in a piece of a file. Throws when no such file is on its way. */
  receiveFileData(number: number, piece: Buffer): void {
    const { item, arriving } = this.findArriving(number)
    // The other side goes on sending until it hears that the file could not be stored.
    if (item.file.state === "failed") return
    item.file.movedBytes += piece.length
    item.file.state = arriving.add(piece)
    if (item.file.state !== "moving") {
      if (item.file.state === "complete") {
        this.arriving.delete(number)
        item.file.path = arriving.path
        item.file.look = arriving.look
      }
      this.ports.link.sendNote({ t: "file-result", number, complete: item.file.state === "complete" } satisfies Note)
    }
    this.ports.onItem(item)
  }

  /** The other side can't read a file any more that it was sending. */
  private stopReceiving(number: number): void {
    const { item, arriving } = this.findArriving(number)
    if (item.file.state === "failed") return
    arriving.abandon()
    item.file.state = "failed"
    this.ports.onItem(item)
  }

  private findArriving(number: number): { item: FileItem; arriving: ArrivingFile } {
    const arriving = this.arriving.get(number)
    const item = this.items[number - 1]
    if (!arriving || item?.kind !== "file") throw new BrokenRuleError(`no file is on its way as number ${number}`)
    return { item, arriving }
  }

  private answer(ref: number, content: Content): void {
    const why = this.whyNot(content)
    if (why) {
      this.ports.link.sendNote({ t: "declined", ref, why } satisfies Note)
      return
    }
    // The guest has to know the number before the host tells how the file with that number went.
    this.ports.link.sendNote({ t: "accepted", ref, number: this.items.length + 1 } satisfies Note)
    this.append(content)
  }

  /** Add an item to this copy of the conversation. Without an origin, the other side wrote it. */
  private append(content: Content, origin?: Origin): Item {
    const number = this.items.length + 1
    const agent = content.kind === "go-on" ? undefined : content.agent
    const author: Author = {
      side: origin ? "mine" : "friend",
      ...(agent === undefined ? {} : { agent }),
      ...(origin?.agent ? { agentId: origin.agent.id } : {}),
    }
    const base = { number, at: Date.now(), author }
    let item: Item
    if (content.kind === "message") item = { ...base, kind: "message", text: content.text }
    else if (content.kind === "file") item = { ...base, kind: "file", file: this.shareFile(number, content, origin?.file) }
    else item = { ...base, kind: "go-on" }
    this.items.push(item)
    // A file of an agent went through the click of a person: it neither counts nor starts anew.
    if (agent === undefined) this.agentMessagesInARow = 0
    else if (item.kind === "message") this.agentMessagesInARow += 1
    this.ports.onItem(item)
    // An empty file has no pieces to wait for.
    if (item.kind === "file" && item.file.size === 0 && !origin) this.receiveFileData(number, Buffer.alloc(0))
    return item
  }

  private shareFile(number: number, announced: Extract<Content, { kind: "file" }>, file?: StoredFile): SharedFile {
    const shared: SharedFile = { name: announced.name, size: announced.size, state: "moving", movedBytes: 0 }
    if (file) return { ...shared, path: file.path, look: file.look }
    const arriving = this.ports.files.receive(number, announced)
    this.arriving.set(number, arriving)
    return { ...shared, name: arriving.name }
  }

  /** Send the files one after the other. */
  private queueFile(number: number, file: StoredFile): void {
    const item = this.items[number - 1] as FileItem
    this.moving = this.moving.then(async () => {
      try {
        for await (const piece of createReadStream(file.path, { highWaterMark: FILE_PIECE_BYTES })) {
          await this.ports.link.sendFileData(number, piece as Buffer)
          if (item.file.state === "failed") break
          item.file.movedBytes += (piece as Buffer).length
          this.ports.onItem(item)
        }
      } catch {
        // The conversation ended while the file was on its way: there is nobody left to tell.
        if (this.isOver) return
        // The file is gone, for example because a virus scanner has taken it away.
        item.file.state = "failed"
        this.ports.link.sendNote({ t: "file-gone", number } satisfies Note)
        this.ports.onItem(item)
      }
    })
  }

  private finishSending(number: number, complete: boolean): void {
    const item = this.items[number - 1]
    if (item?.kind !== "file" || item.author.side !== "mine" || item.file.state === "complete") {
      throw new BrokenRuleError(`number ${number} is no file of this side that is under way`)
    }
    // This side had given the file up before the answer came.
    if (item.file.state === "failed") return
    item.file.state = complete ? "complete" : "failed"
    this.ports.onItem(item)
  }

  private takeAsked(ref: number): Asked {
    const asked = this.asked.get(ref)
    if (!asked) throw new BrokenRuleError(`nobody here asked for ${ref}`)
    this.asked.delete(ref)
    return asked
  }

  private expectSeat(seat: Seat, note: Note): void {
    if (this.seat !== seat) throw new BrokenRuleError(`a ${this.seat} does not get a note of the type "${note.t}"`)
  }

  private expectNumber(number: number): void {
    const next = this.items.length + 1
    if (number !== next) throw new BrokenRuleError(`the next number is ${next}, not ${number}`)
  }
}
