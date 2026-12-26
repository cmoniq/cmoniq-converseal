import type { Item } from "../src/conversation/items.js"
import type { Phase } from "../src/program/phase.js"
import type { WindowEvent, WindowState } from "../src/window/window-protocol.js"
import { until } from "./two-programs.js"

/** A window as the page of converseal opens it, without a browser. */
export class StandInWindow {
  readonly events: WindowEvent[] = []
  private readonly leaving = new AbortController()

  private constructor(
    private readonly origin: string,
    private readonly key: string,
  ) {}

  static async open(address: string): Promise<StandInWindow> {
    const { origin, hash } = new URL(address)
    const answer = await fetch(`${origin}/api/enter`, { method: "POST", body: JSON.stringify({ code: hash.slice(1) }) })
    const { key } = (await answer.json()) as { key: string }
    const window = new StandInWindow(origin, key)
    await window.listen()
    return window
  }

  /** What the window shows at the moment. */
  get phase(): Phase {
    return this.state.phase
  }

  get state(): WindowState {
    const states = this.events.flatMap((event) => (event.type === "state" || event.type === "hello" ? [event.state] : []))
    return states.at(-1)!
  }

  /** Every item as it was told the last time, in the order of the conversation. */
  get items(): readonly Item[] {
    const latest = new Map<number, Item>()
    for (const event of this.events) {
      if (event.type === "hello") for (const item of event.items) latest.set(item.number, item)
      if (event.type === "item") latest.set(event.item.number, event.item)
    }
    return [...latest.values()]
  }

  call(name: string, body?: BodyInit): Promise<Response> {
    const [method, path] = name.split(" ")
    const streams = body instanceof ReadableStream ? { duplex: "half" } : {}
    return fetch(this.origin + path, { method, headers: { "X-Converseal-Key": this.key }, body, ...streams })
  }

  async listen(): Promise<void> {
    const seen = this.events.length
    const { body } = await fetch(`${this.origin}/api/events`, { headers: { "X-Converseal-Key": this.key }, signal: this.leaving.signal })
    // It breaks off when this window leaves.
    this.follow(body!).catch(() => undefined)
    await until(() => this.events.length > seen)
  }

  private async follow(stream: ReadableStream<Uint8Array>): Promise<void> {
    let unfinished = ""
    for await (const text of stream.pipeThrough(new TextDecoderStream() as ReadableWritablePair<string, Uint8Array>)) {
      const lines = (unfinished + text).split("\n")
      unfinished = lines.pop()!
      for (const line of lines) this.events.push(JSON.parse(line) as WindowEvent)
    }
  }

  /** What a page does when it is closed or loaded again. */
  async close(): Promise<void> {
    this.leaving.abort()
    await this.call("POST /api/goodbye")
  }
}
