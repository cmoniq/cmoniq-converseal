import { randomBytes, timingSafeEqual } from "node:crypto"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { parseForeignJson } from "./parse-foreign-json.js"
import { describeError, describeForLog, Refusal } from "./refusal.js"

/** The only address the servers of converseal listen on: no other computer reaches it. */
const LOOPBACK = "127.0.0.1"

/**
 * The header that carries the key of a caller.
 *
 * A page of another site can't send it: the browser would ask this server for permission first,
 * and this server never gives it.
 */
export const KEY_HEADER = "x-converseal-key"

/** The largest JSON body. What one window says to the other is the largest one. */
const MAX_JSON_BYTES = 512 * 1024

/** How long the last answers may take to leave when the server closes. */
const LAST_ANSWERS_MS = 500

/** What every answer tells the browser: keep nothing, guess nothing, tell nobody. */
const HEADERS_OF_EVERY_ANSWER = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
} as const

export interface LocalCall {
  readonly request: IncomingMessage
  readonly response: ServerResponse
  readonly query: URLSearchParams
  /** Aborted when the caller goes away. */
  readonly signal: AbortSignal
  readJson(): Promise<Readonly<Record<string, unknown>>>
}

/** Answers a call. What it returns is sent as JSON, unless it has written the answer itself. */
export type LocalRoute = (call: LocalCall) => unknown

/** Routes by method and path, such as `POST /api/say`. */
export type LocalRoutes = Readonly<Record<string, LocalRoute>>

export interface LocalServerOptions {
  /** What anybody on this computer may call. */
  readonly openRoutes?: LocalRoutes
  /** What only a caller with the key may call. */
  readonly routes: LocalRoutes
  readonly key: string
  readonly log: Pick<Logger, "warn">
  /** The port to take if it is free. Without one, or if another program has it, the system chooses. */
  readonly preferredPort?: number
}

export interface LocalServer {
  readonly port: number
  readonly origin: string
  close(): Promise<void>
}

/** A secret that nobody can guess. */
export function createKey(): string {
  return randomBytes(32).toString("base64url")
}

export function isSameKey(received: unknown, key: string): boolean {
  if (typeof received !== "string") return false
  const [left, right] = [Buffer.from(received), Buffer.from(key)]
  return left.length === right.length && timingSafeEqual(left, right)
}

export function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(value))
}

async function readJson(request: IncomingMessage): Promise<Readonly<Record<string, unknown>>> {
  const pieces: Buffer[] = []
  let size = 0
  for await (const piece of request as AsyncIterable<Buffer>) {
    size += piece.length
    if (size > MAX_JSON_BYTES) throw new Error(`the body is larger than ${MAX_JSON_BYTES} bytes`)
    pieces.push(piece)
  }
  if (size === 0) return {}
  const value = parseForeignJson(Buffer.concat(pieces).toString("utf8"))
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("the body is no JSON object")
  return value as Readonly<Record<string, unknown>>
}

async function listen(server: Server, port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, LOOPBACK, () => {
      server.off("error", reject)
      resolve()
    })
  })
}

/** Start a server that only programs of this computer can reach. */
export async function startLocalServer({ openRoutes = {}, routes, key, log, preferredPort = 0 }: LocalServerOptions): Promise<LocalServer> {
  let origin = ""

  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    for (const [name, value] of Object.entries(HEADERS_OF_EVERY_ANSWER)) response.setHeader(name, value)
    // A page of another site can point a name of its own at this computer. It gives itself away here.
    if (`http://${request.headers.host}` !== origin) {
      sendJson(response, 421, { error: "This server answers only under its own address." })
      return
    }
    // Cut by hand: `new URL` throws at an address such as "//[", and any web page can send one.
    const [path, query] = (request.url ?? "/").split("?", 2)
    const name = `${request.method} ${path}`
    const route = openRoutes[name] ?? routes[name]
    if (!route) {
      sendJson(response, 404, { error: `"${name}" does not exist.` })
      return
    }
    if (!openRoutes[name] && !isSameKey(request.headers[KEY_HEADER], key)) {
      sendJson(response, 401, { error: "The key is missing or wrong." })
      return
    }
    const gone = new AbortController()
    response.on("close", () => gone.abort())
    try {
      const result = await route({ request, response, query: new URLSearchParams(query), signal: gone.signal, readJson: () => readJson(request) })
      if (!response.headersSent) sendJson(response, 200, result ?? {})
    } catch (error) {
      if (!(error instanceof Refusal)) {
        log.warn("a local call failed", { event: "converseal.call.failed", call: name, cause: describeForLog(error) })
      }
      if (response.headersSent) response.destroy()
      else sendJson(response, error instanceof Refusal ? 422 : 500, { error: describeError(error) })
    }
  }

  const server = createServer((request, response) => void answer(request, response))
  await listen(server, preferredPort).catch((error: NodeJS.ErrnoException) => {
    // Windows reserves ranges of ports and answers EACCES for them.
    if (preferredPort === 0 || !["EADDRINUSE", "EACCES"].includes(error.code ?? "")) throw error
    return listen(server, 0)
  })
  const { port } = server.address() as AddressInfo
  origin = `http://${LOOPBACK}:${port}`
  return {
    port,
    origin,
    close: async () => {
      const cut = setTimeout(() => server.closeAllConnections(), LAST_ANSWERS_MS)
      await new Promise<void>((resolve) => server.close(() => resolve()))
      clearTimeout(cut)
    },
  }
}
