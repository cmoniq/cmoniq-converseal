import type { WindowEvent, WindowOutcome } from "../src/window/window-protocol.js"

/** Where the key survives a reload of the page. It is gone when the window is closed. */
const STORED_KEY = "converseal:key"

const RETRY_AFTER_MS = 500
const MAX_ATTEMPTS = 10

/** Why the page hears nothing any more. */
export type Silence = "locked" | "stopped"

/** The file of an item, or a file of an agent that waits for a click. */
export type FileSource = `/api/file?number=${number}` | `/api/waiting-file?id=${number}`

/** The connection of this page to the program that runs on the same computer. */
export class ProgramClient {
  private constructor(private readonly key: string) {}

  /** Get the key with the code in the address, or take the one from before a reload. */
  static async enter(): Promise<ProgramClient | undefined> {
    const code = location.hash.slice(1)
    if (code !== "") {
      history.replaceState(null, "", "/")
      const answer = await fetch("/api/enter", { method: "POST", body: JSON.stringify({ code }) })
      if (answer.ok) sessionStorage.setItem(STORED_KEY, ((await answer.json()) as { key: string }).key)
    }
    const key = sessionStorage.getItem(STORED_KEY)
    return key === null ? undefined : new ProgramClient(key)
  }

  /** Ask the program to do something. */
  async ask<Answer = unknown>(path: `/api/${string}`, body: object = {}): Promise<Answer> {
    return this.post(path, JSON.stringify(body))
  }

  async sendFile(file: File): Promise<WindowOutcome> {
    return this.post(`/api/files?name=${encodeURIComponent(file.name)}`, file)
  }

  /** Read a file, or only its first bytes. */
  async readFile(source: FileSource, bytes?: number): Promise<Blob> {
    const answer = await this.fetch(bytes === undefined ? source : `${source}&bytes=${bytes}`)
    if (!answer.ok) throw new Error("The file is not here any more.")
    return answer.blob()
  }

  /** Tell the program that this window is closing. It works although the page is going away. */
  sayGoodbye(): void {
    void this.fetch("/api/goodbye", { method: "POST", keepalive: true })
  }

  /** Hand every event to the page until the program is gone. A short break is bridged. */
  async listen(onEvent: (event: WindowEvent) => void): Promise<Silence> {
    let hasStopped = false
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const answer = await this.fetch("/api/events").catch(() => undefined)
      if (answer?.status === 401) {
        sessionStorage.removeItem(STORED_KEY)
        return "locked"
      }
      if (answer?.body) {
        attempt = 0
        await readLines(answer.body, (line) => {
          const event = JSON.parse(line) as WindowEvent
          hasStopped = event.type === "stopped"
          onEvent(event)
        })
      }
      if (hasStopped) return "stopped"
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS))
    }
    return "stopped"
  }

  private async post<Answer>(path: string, body: BodyInit): Promise<Answer> {
    const answer = await this.fetch(path, { method: "POST", body })
    const value = (await answer.json()) as Answer & { error?: string }
    if (!answer.ok) throw new Error(value.error)
    return value
  }

  private fetch(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(path, { ...init, headers: { "X-Converseal-Key": this.key } })
  }
}

/** Read a stream line by line until it ends or breaks. */
async function readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let unfinished = ""
  for (;;) {
    const piece = await reader.read().catch(() => undefined)
    if (!piece || piece.done) return
    const lines = (unfinished + decoder.decode(piece.value, { stream: true })).split("\n")
    unfinished = lines.pop()!
    for (const line of lines) onLine(line)
  }
}
