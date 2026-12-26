import { setTimeout as sleep } from "node:timers/promises"
import { parseForeignJson } from "../parse-foreign-json.js"
import type { RoomSecrets } from "../phrase.js"
import { FIRST_NUMBERED_TYPE, FRAME, NUMBER_BYTES, writeNumber, type Frame } from "./frames.js"
import type { OpenChannel } from "./open-channel.js"
import type { SealedChannel } from "./sealed-channel.js"

/** Why a link is over for good. */
export type LinkEnd =
  /** This side ended it. */
  | "you-ended"
  /** The other side ended it. */
  | "friend-ended"
  /** The connection broke and did not come back in time. */
  | "lost"
  /** The other side said something that no converseal program says. */
  | "broken-rules"

export interface LinkTiming {
  /** After this silence the link asks whether the other side is still there. */
  readonly pingAfterMs: number
  /** After this silence the connection counts as broken. */
  readonly brokenAfterMs: number
  /** How long a break may last. */
  readonly giveUpAfterMs: number
  /** The pause between two attempts to come back. */
  readonly retryAfterMs: number
}

export const LINK_TIMING: LinkTiming = {
  pingAfterMs: 10_000,
  brokenAfterMs: 25_000,
  giveUpAfterMs: 5 * 60_000,
  retryAfterMs: 1_000,
}

/**
 * How many bytes of files may be under way without being confirmed.
 *
 * It bounds the memory of both programs, and it keeps a message from waiting behind a whole
 * file: on a slow line of 5 Mbit/s the message waits for less than two seconds.
 */
const FILE_WINDOW_BYTES = 1024 * 1024

export interface LinkHandlers {
  /** A note of the conversation arrived. Throwing ends the link: the note breaks the rules. */
  onNote(note: unknown): void
  /** A piece of a file arrived. Throwing ends the link here too. */
  onFileData(file: number, bytes: Buffer): void
  /** The connection broke; the link is trying to come back. */
  onInterrupted(): void
  onRestored(): void
  /** The cause says which rule was broken. */
  onEnded(reason: LinkEnd, cause?: unknown): void
}

export interface SteadyLinkOptions {
  /** Open a new connection to the same program after a break. */
  readonly reopen: (secrets: RoomSecrets, received: number, signal: AbortSignal) => Promise<OpenChannel>
  readonly handlers: LinkHandlers
  readonly timing?: LinkTiming
}

interface Unconfirmed {
  readonly number: number
  readonly type: number
  readonly body: Buffer
  readonly fileBytes: number
}

/**
 * A link that survives broken connections.
 *
 * Every note and every piece of a file is numbered and kept until the other side has confirmed
 * it. After a break both programs meet again in a room that only they know, tell each other
 * what arrived, and send the rest again.
 */
export class SteadyLink {
  private channel?: SealedChannel
  private rejoin!: RoomSecrets
  private readonly timing: LinkTiming
  private readonly stop = new AbortController()
  private heartbeat?: NodeJS.Timeout
  private unconfirmed: Unconfirmed[] = []
  private fileBytesUnderWay = 0
  private spaceWaiters: (() => void)[] = []
  private lastSent = 0
  private lastReceived = 0
  private heardAt = Date.now()
  private endedBecause?: LinkEnd

  constructor(private readonly options: SteadyLinkOptions) {
    this.timing = options.timing ?? LINK_TIMING
  }

  /** Begin with the first connection. The handlers may be called before this returns. */
  start(first: OpenChannel): void {
    this.rejoin = first.rejoin
    this.heartbeat = setInterval(() => this.checkPulse(), this.timing.pingAfterMs / 2)
    this.attach(first)
  }

  /** Whether the connection is up right now. */
  get isUp(): boolean {
    return this.channel !== undefined
  }

  sendNote(note: object): void {
    this.sendNumbered(FRAME.note, Buffer.from(JSON.stringify(note)), 0)
  }

  /** Send a piece of a file. Resolves once it is under way; waits while too much already is. */
  async sendFileData(file: number, bytes: Buffer): Promise<void> {
    while (this.fileBytesUnderWay >= FILE_WINDOW_BYTES && this.endedBecause === undefined) {
      await new Promise<void>((resolve) => this.spaceWaiters.push(resolve))
    }
    if (this.endedBecause !== undefined) throw new Error("the conversation is over")
    this.sendNumbered(FRAME.fileData, Buffer.concat([writeNumber(file), bytes]), bytes.length)
  }

  /** End the link for both sides. Resolves when the other side had the chance to hear of it. */
  async end(): Promise<void> {
    const channel = this.channel
    this.close("you-ended")
    await channel?.finish(FRAME.bye)
  }

  private sendNumbered(type: number, body: Buffer, fileBytes: number): void {
    if (this.endedBecause !== undefined) return
    this.lastSent += 1
    const frame: Unconfirmed = { number: this.lastSent, type, body, fileBytes }
    this.unconfirmed.push(frame)
    this.fileBytesUnderWay += fileBytes
    this.channel?.send(type, writeNumber(frame.number), body)
  }

  /** Go on with a fresh connection. */
  private attach({ channel, greeting }: OpenChannel): void {
    this.channel = channel
    this.heardAt = Date.now()
    this.forgetConfirmed(greeting.received)
    for (const { type, number, body } of this.unconfirmed) channel.send(type, writeNumber(number), body)
    void channel.closed.then(() => this.recover(channel))
    channel.consume((frame) => {
      // A frame of an earlier connection is sent again on this one, so it must not count twice.
      if (this.channel !== channel) return
      try {
        this.receive(channel, frame)
      } catch (error) {
        this.close("broken-rules", error)
      }
    })
  }

  private receive(channel: SealedChannel, frame: Frame): void {
    this.heardAt = Date.now()
    if (frame.type >= FIRST_NUMBERED_TYPE) {
      this.receiveNumbered(channel, frame)
      return
    }
    if (frame.type === FRAME.ack) this.forgetConfirmed(frame.body.readUInt32BE(0))
    if (frame.type === FRAME.ping) channel.send(FRAME.pong)
    if (frame.type === FRAME.bye) this.close("friend-ended")
  }

  private receiveNumbered(channel: SealedChannel, { type, body }: Frame): void {
    const number = body.readUInt32BE(0)
    const content = body.subarray(NUMBER_BYTES)
    if (number > this.lastReceived + 1) throw new Error(`frame ${number} came after frame ${this.lastReceived}`)
    const isNew = number === this.lastReceived + 1
    if (isNew) this.lastReceived = number
    channel.send(FRAME.ack, writeNumber(this.lastReceived))
    if (!isNew) return
    if (type === FRAME.note) this.options.handlers.onNote(parseForeignJson(content.toString("utf8")))
    if (type === FRAME.fileData) this.options.handlers.onFileData(content.readUInt32BE(0), content.subarray(NUMBER_BYTES))
  }

  private forgetConfirmed(received: number): void {
    const delivered = this.unconfirmed.filter(({ number }) => number <= received)
    if (delivered.length === 0) return
    this.unconfirmed = this.unconfirmed.slice(delivered.length)
    this.fileBytesUnderWay -= delivered.reduce((sum, { fileBytes }) => sum + fileBytes, 0)
    this.wakeSpaceWaiters()
  }

  private wakeSpaceWaiters(): void {
    for (const wake of this.spaceWaiters.splice(0)) wake()
  }

  /** Notice a connection that died without saying so, for example when a laptop lost its Wi-Fi. */
  private checkPulse(): void {
    if (!this.channel) return
    const silence = Date.now() - this.heardAt
    if (silence >= this.timing.brokenAfterMs) this.channel.destroy()
    else if (silence >= this.timing.pingAfterMs) this.channel.send(FRAME.ping)
  }

  /** Come back after a break, or give up. */
  private async recover(broken: SealedChannel): Promise<void> {
    if (this.channel !== broken || this.endedBecause !== undefined) return
    this.channel = undefined
    this.options.handlers.onInterrupted()
    const inTime = AbortSignal.any([this.stop.signal, AbortSignal.timeout(this.timing.giveUpAfterMs)])
    while (!inTime.aborted) {
      try {
        const next = await this.options.reopen(this.rejoin, this.lastReceived, inTime)
        if (inTime.aborted) {
          next.channel.destroy()
          break
        }
        this.attach(next)
        this.options.handlers.onRestored()
        return
      } catch {
        // Expected while the other side is still away. The time limit ends the attempts.
        await sleep(this.timing.retryAfterMs, undefined, { signal: inTime }).catch(() => undefined)
      }
    }
    this.close("lost")
  }

  private close(reason: LinkEnd, cause?: unknown): void {
    if (this.endedBecause !== undefined) return
    this.endedBecause = reason
    clearInterval(this.heartbeat)
    this.stop.abort()
    this.unconfirmed = []
    this.wakeSpaceWaiters()
    if (reason !== "you-ended") this.channel?.destroy()
    this.channel = undefined
    this.options.handlers.onEnded(reason, cause)
  }
}
