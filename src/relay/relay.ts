/**
 * The relay: a Cloudflare Worker that lets two programs meet in a room and passes sealed bytes
 * from one to the other.
 *
 * It cannot read what it passes on, and it stores nothing: no phrase, no message, no log. A room
 * exists only while somebody is connected to it.
 */
import { workerGlobals, type RelayEnvironment, type RoomContext, type WorkerSocket } from "./cloudflare-runtime.js"
import { MAX_RELAY_MESSAGE_BYTES, RELAY_CLOSE, RELAY_TEXT, SEAT_PATH_PATTERN, type Seat } from "./relay-protocol.js"

/** `WebSocket.OPEN`. A socket that is closing is still listed by the runtime. */
const SOCKET_OPEN = 1

/** What the relay remembers about a connection while the room sleeps. */
interface Sitting {
  /** The same for a host and the guest who joined that host. */
  readonly sitting: string
}

/** Answer a WebSocket request by closing it with a code: a WebSocket client sees no HTTP status. */
function refuseSeat(code: number, reason: string): Response {
  const { WebSocketPair, Response: SocketResponse } = workerGlobals()
  const { 0: client, 1: server } = new WebSocketPair()
  server.accept()
  server.close(code, reason)
  return new SocketResponse(null, { status: 101, webSocket: client })
}

/** Tell a program that its connection is over and close it. It may already be gone. */
function dismiss(socket: WorkerSocket, code: number, reason: string): void {
  try {
    socket.send(RELAY_TEXT.over)
    socket.close(code, reason)
  } catch {
    // The connection was already closed, and closed is what it should be.
  }
}

function sittingOf(socket: WorkerSocket): string {
  return (socket.deserializeAttachment() as Sitting).sitting
}

/** One room: a seat for the host, a seat for the guest. */
export class Room {
  constructor(private readonly context: RoomContext) {
    // The runtime answers a ping by itself, so that a waiting room can keep sleeping.
    const { WebSocketRequestResponsePair } = workerGlobals()
    context.setWebSocketAutoResponse(new WebSocketRequestResponsePair(RELAY_TEXT.ping, RELAY_TEXT.pong))
  }

  async fetch(request: Request): Promise<Response> {
    const seat = SEAT_PATH_PATTERN.exec(new URL(request.url).pathname)?.[2] as Seat
    return seat === "host" ? this.seatHost() : this.seatGuest()
  }

  /**
   * Seat a host.
   *
   * A host who comes again has lost the connection before, so whatever is still seated belongs
   * to that lost connection and has to go.
   */
  private seatHost(): Response {
    for (const socket of this.context.getWebSockets()) dismiss(socket, RELAY_CLOSE.replaced, "the host came again")
    return this.seat("host", crypto.randomUUID())
  }

  private seatGuest(): Response {
    const host = this.openSocket("host")
    if (!host) return refuseSeat(RELAY_CLOSE.nobodyWaiting, "nobody is waiting in this room")
    if (this.openSocket("guest")) return refuseSeat(RELAY_CLOSE.taken, "the room already has a guest")
    const response = this.seat("guest", sittingOf(host))
    for (const socket of [host, this.openSocket("guest")]) socket?.send(RELAY_TEXT.ready)
    return response
  }

  private seat(seat: Seat, sitting: string): Response {
    const { WebSocketPair, Response: SocketResponse } = workerGlobals()
    const { 0: client, 1: server } = new WebSocketPair()
    this.context.acceptWebSocket(server, [seat])
    server.serializeAttachment({ sitting } satisfies Sitting)
    return new SocketResponse(null, { status: 101, webSocket: client })
  }

  private openSocket(seat: Seat): WorkerSocket | undefined {
    return this.context.getWebSockets(seat).find((socket) => socket.readyState === SOCKET_OPEN)
  }

  /** The connection on the other seat of the same sitting. */
  private partnerOf(socket: WorkerSocket): WorkerSocket | undefined {
    const sitting = sittingOf(socket)
    return this.context
      .getWebSockets()
      .find((other) => other !== socket && other.readyState === SOCKET_OPEN && sittingOf(other) === sitting)
  }

  webSocketMessage(socket: WorkerSocket, message: string | ArrayBuffer): void {
    if (typeof message === "string") return
    if (message.byteLength > MAX_RELAY_MESSAGE_BYTES) {
      dismiss(socket, RELAY_CLOSE.tooLarge, `a message may have ${MAX_RELAY_MESSAGE_BYTES} bytes`)
      return
    }
    this.partnerOf(socket)?.send(message)
  }

  webSocketClose(socket: WorkerSocket): void {
    this.releasePartner(socket)
    // The documentation asks for an answering close, also when the runtime already sent one.
    dismiss(socket, 1000, "closed")
  }

  webSocketError(socket: WorkerSocket): void {
    this.releasePartner(socket)
  }

  private releasePartner(socket: WorkerSocket): void {
    const partner = this.partnerOf(socket)
    if (partner) dismiss(partner, RELAY_CLOSE.otherSideLeft, "the other side is gone")
  }
}

export default {
  async fetch(request: Request, env: RelayEnvironment): Promise<Response> {
    const path = new URL(request.url).pathname
    if (path === "/") {
      return new Response("This is a relay of converseal. It passes sealed conversations on and cannot read them.\n")
    }
    const room = SEAT_PATH_PATTERN.exec(path)?.[1]
    if (room === undefined) return new Response("Not found\n", { status: 404 })
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("A room is joined with a WebSocket.\n", { status: 426, headers: { Upgrade: "websocket" } })
    }
    if (env.JOIN_LIMIT) {
      const { success } = await env.JOIN_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") ?? "unknown" })
      if (!success) return refuseSeat(RELAY_CLOSE.tooManyJoins, "too many joins from this address, wait a minute")
    }
    return env.ROOM.get(env.ROOM.idFromName(room)).fetch(request)
  },
}
