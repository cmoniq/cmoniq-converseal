import { Duplex } from "node:stream"
import { MAX_RELAY_MESSAGE_BYTES, RELAY_CLOSE, RELAY_TEXT, seatPath, type Seat } from "../relay/relay-protocol.js"

/** How long the relay may take to accept a connection. */
const ACCEPT_WITHIN_MS = 15_000

/** How often a waiting program shows the relay that it is still there. */
const PING_RELAY_EVERY_MS = 20_000

/** After this silence a waiting program assumes that its connection to the relay is dead. */
const RELAY_SILENT_AFTER_MS = 3 * PING_RELAY_EVERY_MS

/** Why there is no connection to the other side. */
export type RelayTrouble = "unreachable" | "nobody-waiting" | "taken" | "too-many-joins" | "lost"

export class RelayError extends Error {
  constructor(
    readonly trouble: RelayTrouble,
    message: string,
  ) {
    super(message)
    this.name = "RelayError"
  }
}

const TROUBLE_OF_CLOSE_CODE: ReadonlyMap<number, RelayTrouble> = new Map([
  [RELAY_CLOSE.nobodyWaiting, "nobody-waiting"],
  [RELAY_CLOSE.taken, "taken"],
  [RELAY_CLOSE.tooManyJoins, "too-many-joins"],
])

export interface SeatRequest {
  /** The address of the relay. */
  readonly relay: URL
  readonly room: string
  readonly seat: Seat
  /** Gives the seat up while it waits. */
  readonly signal: AbortSignal
  /** Called once the relay has accepted the seat, while the other side is still missing. */
  readonly onWaiting?: () => void
}

/**
 * The connection to the other side, through the relay, as a stream of bytes.
 *
 * What is written here is seen by the relay: only sealed bytes may be.
 */
export class RelaySocket extends Duplex {
  constructor(private readonly socket: WebSocket) {
    super({ allowHalfOpen: false })
    socket.addEventListener("message", ({ data }) => {
      if (typeof data !== "string") this.push(Buffer.from(data as ArrayBuffer))
      else if (data === RELAY_TEXT.over) this.stopReading()
    })
    socket.addEventListener("close", () => this.stopReading())
  }

  private stopReading(): void {
    this.push(null)
    this.destroy()
  }

  override _read(): void {
    // The relay sends on its own; the window of the steady link bounds how much is under way.
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: () => void): void {
    this.ship(chunk)
    done()
  }

  override _writev(chunks: { chunk: Buffer }[], done: () => void): void {
    this.ship(Buffer.concat(chunks.map(({ chunk }) => chunk)))
    done()
  }

  override _final(done: () => void): void {
    this.socket.close()
    done()
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    this.socket.close()
    done(error)
  }

  /** Send in messages that the relay passes on. */
  private ship(bytes: Buffer): void {
    for (let start = 0; start < bytes.length; start += MAX_RELAY_MESSAGE_BYTES) {
      this.socket.send(bytes.subarray(start, start + MAX_RELAY_MESSAGE_BYTES))
    }
  }
}

/** Take a seat in a room of the relay and wait until the other side is there. */
export function takeSeat({ relay, room, seat, signal, onWaiting }: SeatRequest): Promise<RelaySocket> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason as Error)
      return
    }
    // connection: outside — the relay
    const socket = new WebSocket(new URL(seatPath(room, seat), relay))
    socket.binaryType = "arraybuffer"
    let accepted = false
    let heardAt = Date.now()

    const settle = (): void => {
      clearTimeout(acceptTimer)
      clearInterval(pingTimer)
      signal.removeEventListener("abort", giveUp)
    }
    const fail = (error: Error): void => {
      settle()
      socket.close()
      reject(error)
    }
    const giveUp = (): void => fail(signal.reason as Error)
    const acceptTimer = setTimeout(
      () => fail(new RelayError("unreachable", `the relay ${relay.host} did not answer within ${ACCEPT_WITHIN_MS / 1000} seconds`)),
      ACCEPT_WITHIN_MS,
    )
    const pingTimer = setInterval(() => {
      if (!accepted) return
      if (Date.now() - heardAt > RELAY_SILENT_AFTER_MS) fail(new RelayError("lost", "the relay stopped answering"))
      else socket.send(RELAY_TEXT.ping)
    }, PING_RELAY_EVERY_MS)
    signal.addEventListener("abort", giveUp, { once: true })

    socket.addEventListener("open", () => {
      accepted = true
      heardAt = Date.now()
      clearTimeout(acceptTimer)
      if (seat === "host") onWaiting?.()
    })
    socket.addEventListener("message", ({ data }) => {
      heardAt = Date.now()
      if (data === RELAY_TEXT.over) fail(new RelayError("lost", "the relay ended the wait"))
      if (data !== RELAY_TEXT.ready) return
      settle()
      resolve(new RelaySocket(socket))
    })
    socket.addEventListener("close", ({ code, reason }) => {
      const trouble = TROUBLE_OF_CLOSE_CODE.get(code) ?? (accepted ? "lost" : "unreachable")
      const cause = reason || (accepted ? `the connection closed with code ${code}` : `no connection to ${relay.host}`)
      fail(new RelayError(trouble, cause))
    })
  })
}
