import { randomBytes } from "node:crypto"
import { createReadStream, readdirSync, readFileSync } from "node:fs"
import type { ServerResponse } from "node:http"
import { extname, join } from "node:path"
import type { Logger } from "@cmoniq/cmoniq-logging"
import type { AgentPrograms } from "../agent-programs.js"
import type { ClaudeCompanion } from "../companion/claude-companion.js"
import type { StartChecks } from "../start-checks.js"
import { MAX_WINDOW_MESSAGE_CHARACTERS } from "../conversation/notes.js"
import { FileTooLargeError } from "../conversation/session-files.js"
import { MAX_AGENT_MESSAGES_IN_A_ROW, MAX_FILE_BYTES, MAX_MESSAGE_CHARACTERS } from "../limits.js"
import { createKey, sendJson, startLocalServer, type LocalCall, type LocalRoutes, type LocalServer } from "../local-server.js"
import type { Program, ProgramEvent, ProgramState } from "../program/program.js"
import type { StartCommand, WindowEvent, WindowLimits, WindowOutcome, WindowState } from "./window-protocol.js"

/**
 * How long a closed window may stay away before it counts as closed.
 *
 * A page says goodbye when it is closed and also when it is only loaded again.
 */
const COME_BACK_WITHIN_MS = 4_000

/** The page may load its own files and talk to this server. Nothing else, whatever a message contains. */
const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ")

const TYPE_OF_ENDING: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
}

const LIMITS: WindowLimits = {
  messageCharacters: MAX_MESSAGE_CHARACTERS,
  fileBytes: MAX_FILE_BYTES,
  agentMessagesInARow: MAX_AGENT_MESSAGES_IN_A_ROW,
}

export interface WindowServerOptions {
  readonly program: Program
  /** The folder with the compiled page. */
  readonly pageFolder: string
  readonly agentPrograms: Pick<AgentPrograms, "list" | "setUp">
  readonly companion: Pick<ClaudeCompanion, "state" | "place" | "stop" | "subscribe">
  readonly checks: Pick<StartChecks, "list" | "run">
  /** What a friend runs, for the invitation. */
  readonly startCommand: StartCommand
  readonly log: Pick<Logger, "warn">
  /** The person has closed the last window. */
  readonly onClosed: () => void
  /** The port to take if it is free. */
  readonly preferredPort?: number
  readonly comeBackWithinMs?: number
}

function describeState({ agentPrograms, companion, checks, program }: WindowServerOptions, { waitingFiles, ...state }: ProgramState = program.state): WindowState {
  return {
    ...state,
    programs: agentPrograms.list(),
    companion: { ...companion.state, ...companion.place },
    checks: checks.list(),
    waitingFiles: waitingFiles.map(({ id, agent, file, source, reason }) => ({
      id,
      agent: agent.name,
      name: file.name,
      size: file.size,
      look: file.look,
      source,
      ...(reason === undefined ? {} : { reason }),
    })),
  }
}

/**
 * The server behind the window.
 *
 * The window opens and ends conversations and answers for files, so its address contains a code
 * that works once: the browser that opens it first gets the key, and nobody after it.
 */
export class WindowServer {
  private readonly key = createKey()
  private readonly launchCodes = new Set<string>()
  private readonly openWindows = new Set<ServerResponse>()
  private server!: LocalServer
  private readonly unsubscribe: () => void

  private constructor(private readonly options: WindowServerOptions) {
    this.unsubscribe = options.program.subscribe((event) => this.tellWindows(this.describeEvent(event)))
    options.companion.subscribe(() => this.tellState())
  }

  static async start(options: WindowServerOptions): Promise<WindowServer> {
    const windows = new WindowServer(options)
    windows.server = await startLocalServer({
      preferredPort: options.preferredPort,
      openRoutes: { ...windows.routesOfPage(), "POST /api/enter": (call) => windows.enter(call) },
      routes: windows.routesOfPerson(),
      key: windows.key,
      log: options.log,
    })
    return windows
  }

  /** An address that opens one window. The code stays in the browser: a fragment is never sent. */
  createAddress(): string {
    const code = randomBytes(16).toString("base64url")
    this.launchCodes.add(code)
    return `${this.server.origin}/#${code}`
  }

  async close(): Promise<void> {
    this.unsubscribe()
    this.tellWindows({ type: "stopped" })
    for (const window of this.openWindows) window.end()
    await this.server.close()
  }

  private describeEvent(event: ProgramEvent): WindowEvent {
    return event.type === "state" ? { type: "state", state: describeState(this.options, event.state) } : event
  }

  /** Something next to the conversation has changed. */
  tellState(): void {
    this.tellWindows({ type: "state", state: describeState(this.options) })
  }

  private tellWindows(event: WindowEvent): void {
    const line = `${JSON.stringify(event)}\n`
    for (const window of this.openWindows) window.write(line)
  }

  private routesOfPage(): LocalRoutes {
    const { pageFolder } = this.options
    const names = readdirSync(pageFolder).filter((name) => extname(name) in TYPE_OF_ENDING)
    const routes = names.map((name) => {
      const content = readFileSync(join(pageFolder, name))
      const headers = { "Content-Type": TYPE_OF_ENDING[extname(name)]!, "Content-Security-Policy": PAGE_POLICY }
      const path = name === "index.html" ? "/" : `/${name}`
      return [`GET ${path}`, ({ response }: LocalCall) => void response.writeHead(200, headers).end(content)] as const
    })
    return Object.fromEntries(routes)
  }

  /** Trade the code from the address for the key. */
  private async enter({ readJson, response }: LocalCall): Promise<unknown> {
    const { code } = await readJson()
    if (this.launchCodes.delete(String(code))) return { key: this.key }
    sendJson(response, 403, { error: "This address was already used." })
    return undefined
  }

  /** What only a person does. No agent gets the key to these. */
  private routesOfPerson(): LocalRoutes {
    const { program } = this.options
    return {
      "GET /api/events": (call) => this.streamEvents(call),
      "POST /api/goodbye": () => this.expectReturn(),
      "POST /api/set-up": () => {
        this.options.agentPrograms.setUp()
        this.tellState()
      },
      "POST /api/check": () => this.options.checks.run(),
      "POST /api/stop-claude": () => this.options.companion.stop(),
      "POST /api/start": () => void program.startConversation(),
      "POST /api/join": async ({ readJson }) => void program.joinConversation(String((await readJson()).phrase ?? "")),
      "POST /api/leave": () => program.leave(),
      "POST /api/reset": () => {
        program.reset()
        void this.options.checks.run()
      },
      "POST /api/say": async ({ readJson }) => program.say(String((await readJson()).text ?? "")),
      "POST /api/files": (call) => this.sendFile(call),
      "POST /api/answer": async ({ readJson }) => {
        const { id, send } = await readJson()
        return program.answerWaitingFile(Number(id), send === true)
      },
      "POST /api/go-on": () => program.letAgentsGoOn(),
      "POST /api/window-message": async ({ readJson }) => {
        const { topic, data } = await readJson()
        if (JSON.stringify(data ?? null).length > MAX_WINDOW_MESSAGE_CHARACTERS) throw new Error("the message to the other window is too large")
        program.sendWindowMessage(String(topic), data ?? null)
      },
      "GET /api/file": (call) => {
        const item = program.items[Number(call.query.get("number")) - 1]
        this.streamFile(call, item?.kind === "file" ? item.file.path : undefined)
      },
      "GET /api/waiting-file": (call) => {
        const waiting = program.state.waitingFiles.find(({ id }) => id === Number(call.query.get("id")))
        this.streamFile(call, waiting?.file.path)
      },
    }
  }

  private streamEvents({ response }: LocalCall): void {
    const { program, startCommand, checks } = this.options
    const state = describeState(this.options)
    const hello: WindowEvent = { type: "hello", limits: LIMITS, startCommand, state, items: program.items }
    response.writeHead(200, { "Content-Type": "application/x-ndjson; charset=utf-8", Connection: "close" })
    response.write(`${JSON.stringify(hello)}\n`)
    this.openWindows.add(response)
    if (program.state.phase.name === "start") void checks.run()
    response.on("close", () => this.openWindows.delete(response))
  }

  /** A window said goodbye. When no window comes back, the person has closed converseal. */
  private expectReturn(): void {
    setTimeout(() => {
      if (this.openWindows.size === 0) this.options.onClosed()
    }, this.options.comeBackWithinMs ?? COME_BACK_WITHIN_MS).unref()
  }

  private async sendFile({ request, query }: LocalCall): Promise<WindowOutcome> {
    try {
      return await this.options.program.sendChosenFile(request, query.get("name") ?? "")
    } catch (error) {
      if (error instanceof FileTooLargeError) return { added: false, why: "too-large" }
      throw error
    }
  }

  /** Hand a file to the page, or only its beginning. The page decides what it shows of it. */
  private streamFile({ response, query }: LocalCall, path: string | undefined): void {
    if (path === undefined) {
      sendJson(response, 404, { error: "This file is not here (any more)." })
      return
    }
    const bytes = Number(query.get("bytes"))
    response.writeHead(200, { "Content-Type": "application/octet-stream" })
    const file = createReadStream(path, bytes > 0 ? { end: bytes - 1 } : {})
    file.on("error", () => response.destroy())
    file.pipe(response)
  }
}
