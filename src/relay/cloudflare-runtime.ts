/**
 * The parts of the Cloudflare Workers runtime that the relay uses.
 *
 * NOTE: declared by hand instead of adding `@cloudflare/workers-types`: that package replaces
 * the global types of Node, and everything else in this package runs on Node.
 */

/** A WebSocket on the side of the Worker. */
export interface WorkerSocket {
  readonly readyState: number
  accept(): void
  send(data: string | ArrayBuffer): void
  close(code?: number, reason?: string): void
  serializeAttachment(value: unknown): void
  deserializeAttachment(): unknown
}

/** What the runtime hands to a room: its connections survive while the room sleeps. */
export interface RoomContext {
  acceptWebSocket(socket: WorkerSocket, tags?: string[]): void
  getWebSockets(tag?: string): WorkerSocket[]
  setWebSocketAutoResponse(pair: unknown): void
}

/** The bindings of the relay, named in its configuration. */
export interface RelayEnvironment {
  readonly ROOM: {
    idFromName(name: string): unknown
    get(id: unknown): { fetch(request: Request): Promise<Response> }
  }
  /** Absent on a relay that is run without a limit. */
  readonly JOIN_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> }
}

/** The globals of the runtime that Node does not have. */
interface WorkerGlobals {
  readonly WebSocketPair: new () => { 0: WorkerSocket; 1: WorkerSocket }
  readonly WebSocketRequestResponsePair: new (request: string, response: string) => unknown
  readonly Response: new (body: null, init: { status: 101; webSocket: WorkerSocket }) => Response
}

/** The globals are read at the moment of the call: a test puts its own in their place. */
export function workerGlobals(): WorkerGlobals {
  return globalThis as unknown as WorkerGlobals
}
