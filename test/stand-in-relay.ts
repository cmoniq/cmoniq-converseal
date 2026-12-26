import { randomUUID } from "node:crypto"
import { createServer, type IncomingMessage } from "node:http"
import type { AddressInfo } from "node:net"
import type { Duplex } from "node:stream"
import { WebSocketServer, type WebSocket as NodeSocket } from "ws"
import type { RoomContext, WorkerSocket } from "../src/relay/cloudflare-runtime.js"
import relay, { Room } from "../src/relay/relay.js"
import type { Seat } from "../src/relay/relay-protocol.js"

/**
 * A small stand-in for the Cloudflare runtime, so that the tests run the real code of the relay
 * without an account and without a download of 200 MB.
 *
 * The same tests run against a real runtime when `CONVERSEAL_TEST_RELAY` names its address.
 */

const CONNECTING = 0
const OPEN = 1
const CLOSED = 3

class AutoResponsePair {
  constructor(
    readonly request: string,
    readonly response: string,
  ) {}
}

/** The end of a connection that the Worker holds. */
class StandInSocket implements WorkerSocket {
  readyState = CONNECTING
  private attachment: unknown
  private line?: NodeSocket
  private readonly early: ((line: NodeSocket) => void)[] = []

  accept(): void {
    this.readyState = OPEN
  }
  send(data: string | ArrayBuffer): void {
    this.whenConnected((line) => line.send(data))
  }
  close(code?: number, reason?: string): void {
    this.readyState = CLOSED
    this.whenConnected((line) => line.close(code, reason))
  }
  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value)
  }
  deserializeAttachment(): unknown {
    return this.attachment
  }
  connect(line: NodeSocket): void {
    this.line = line
    for (const action of this.early.splice(0)) action(line)
  }
  private whenConnected(action: (line: NodeSocket) => void): void {
    if (this.line) action(this.line)
    else this.early.push(action)
  }
}

class StandInPair {
  readonly 0: StandInSocket
  readonly 1: StandInSocket
  constructor() {
    const socket = new StandInSocket()
    this[0] = socket
    this[1] = socket
  }
}

/** Node refuses to build a response with the status 101; the Workers runtime needs it. */
const NodeResponse = globalThis.Response
class SocketResponse extends NodeResponse {
  readonly webSocket?: StandInSocket
  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: StandInSocket }) {
    super(body, init?.webSocket ? {} : init)
    this.webSocket = init?.webSocket
  }
}

interface Seated {
  readonly socket: StandInSocket
  readonly tags: readonly string[]
  line?: NodeSocket
}

class StandInRoom {
  readonly seated: Seated[] = []
  readonly room: Room
  private autoResponse?: AutoResponsePair

  constructor() {
    const context: RoomContext = {
      acceptWebSocket: (socket, tags = []) => {
        socket.accept()
        this.seated.push({ socket: socket as StandInSocket, tags })
      },
      getWebSockets: (tag) =>
        this.seated.filter(({ tags }) => tag === undefined || tags.includes(tag)).map(({ socket }) => socket),
      setWebSocketAutoResponse: (pair) => {
        this.autoResponse = pair as AutoResponsePair
      },
    }
    this.room = new Room(context)
  }

  connect(socket: StandInSocket, line: NodeSocket, isSilent: () => boolean): void {
    const seated = this.seated.find((entry) => entry.socket === socket)
    if (seated) {
      seated.line = line
      line.on("message", (data: Buffer, isBinary) => {
        if (isSilent()) return
        const message = isBinary ? new Uint8Array(data).buffer : data.toString("utf8")
        if (message === this.autoResponse?.request) line.send(this.autoResponse.response)
        else this.room.webSocketMessage(socket, message)
      })
      line.on("close", () => {
        socket.readyState = CLOSED
        this.room.webSocketClose(socket)
        this.seated.splice(this.seated.indexOf(seated), 1)
      })
    }
    line.on("error", () => line.terminate())
    socket.connect(line)
  }
}

export interface StandInRelay {
  readonly address: URL
  /** Every message the relay saw: the proof of what it can read. */
  readonly seen: Buffer[]
  /** The number of connections that are seated at the moment. */
  seatedCount(): number
  /** Cut the connection of a seat in every room, the way a lost Wi-Fi does with a warning. */
  cut(seat?: Seat): void
  /** Swallow everything without closing anything, the way a dead network does. */
  setSilent(silent: boolean): void
  close(): Promise<void>
}

export async function startStandInRelay(options: { joinLimit?: number } = {}): Promise<StandInRelay> {
  Object.assign(globalThis, {
    WebSocketPair: StandInPair,
    WebSocketRequestResponsePair: AutoResponsePair,
    Response: SocketResponse,
  })
  const rooms = new Map<string, StandInRoom>()
  const seen: Buffer[] = []
  let silent = false
  let joins = 0
  const environment = {
    ROOM: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        const room = rooms.get(id as string) ?? new StandInRoom()
        rooms.set(id as string, room)
        return { fetch: (request: Request) => room.room.fetch(request) }
      },
    },
    ...(options.joinLimit === undefined
      ? {}
      : { JOIN_LIMIT: { limit: async () => ({ success: (joins += 1) <= options.joinLimit! }) } }),
  }

  const toRequest = (incoming: IncomingMessage): Request =>
    new Request(`http://relay.test${incoming.url}`, {
      headers: { "CF-Connecting-IP": "192.0.2.1", ...(incoming.headers.upgrade ? { "X-Upgrade": "1" } : {}) },
    })
  /** `fetch` drops the header `Upgrade`, so the request answers for it. */
  const withUpgrade = (request: Request, upgrade: string | undefined): Request =>
    new Proxy(request, {
      get: (target, key) => {
        if (key === "headers") return { get: (name: string) => (name === "Upgrade" ? upgrade : target.headers.get(name)) }
        return Reflect.get(target, key, target) as unknown
      },
    })

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 })
  const server = createServer((incoming, outgoing) => {
    void relay.fetch(withUpgrade(toRequest(incoming), undefined), environment).then(async (response) => {
      outgoing.writeHead(response.status).end(await response.text())
    })
  })
  server.on("upgrade", (incoming: IncomingMessage, line: Duplex, head: Buffer) => {
    void relay.fetch(withUpgrade(toRequest(incoming), "websocket"), environment).then((response) => {
      const socket = (response as SocketResponse).webSocket
      if (!socket) {
        line.end(`HTTP/1.1 ${response.status} Refused\r\n\r\n`)
        return
      }
      sockets.handleUpgrade(incoming, line, head, (connection) => {
        connection.on("message", (data: Buffer, isBinary) => {
          if (isBinary) seen.push(Buffer.from(data))
        })
        const room = [...rooms.values()].find(({ seated }) => seated.some((entry) => entry.socket === socket))
        if (room) room.connect(socket, connection, () => silent)
        else socket.connect(connection)
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const allSeated = (): Seated[] => [...rooms.values()].flatMap(({ seated }) => seated)
  return {
    address: new URL(`ws://127.0.0.1:${(server.address() as AddressInfo).port}`),
    seen,
    seatedCount: () => allSeated().length,
    cut: (seat) => {
      for (const { line, tags } of allSeated()) if (seat === undefined || tags.includes(seat)) line?.terminate()
    },
    setSilent: (value) => {
      silent = value
    },
    close: async () => {
      for (const line of sockets.clients) line.terminate()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

/** A room name that no other test uses. */
export function newRoom(): string {
  return randomUUID().replaceAll("-", "")
}

/** The relay under test: a real one when the environment names it, the stand-in otherwise. */
export async function startTestRelay(): Promise<Pick<StandInRelay, "address" | "close">> {
  const named = process.env.CONVERSEAL_TEST_RELAY
  if (named) return { address: new URL(named), close: async () => undefined }
  return startStandInRelay()
}
