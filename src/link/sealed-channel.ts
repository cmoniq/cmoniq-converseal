import { constants } from "node:crypto"
import type { Socket } from "node:net"
import tls from "node:tls"
import { KEY_BYTES, ROOM_BYTES, splitSecrets, type RoomSecrets } from "../phrase.js"
import type { Seat } from "../relay/relay-protocol.js"
import { FrameReader, writeFrame, type Frame } from "./frames.js"
import type { RelaySocket } from "./relay-socket.js"

/**
 * TLS as Node ships it, with the key from the phrase in the place of certificates.
 *
 * Both sides prove that they know the key, and every connection makes up its own session keys
 * (X25519): who learns a phrase later can read nothing that was recorded before.
 */
const TLS_CHOICE = {
  ciphers: "ECDHE-PSK-CHACHA20-POLY1305",
  minVersion: "TLSv1.2",
  maxVersion: "TLSv1.2",
  ecdhCurve: "X25519",
  secureOptions: constants.SSL_OP_NO_RENEGOTIATION | constants.SSL_OP_NO_TICKET,
} as const

const KEY_IDENTITY = "converseal"

/** The label under which TLS derives the secrets for coming back after a break (RFC 5705). */
const REJOIN_LABEL = "EXPERIMENTAL converseal rejoin"

/** How long the last frame may take to leave before the connection is cut. */
const FINISH_WITHIN_MS = 2_000

function startTls(socket: RelaySocket, seat: Seat, key: Buffer): tls.TLSSocket {
  if (seat === "guest") {
    // connection: outside — the converseal of the other person, through the relay
    return tls.connect({
      ...TLS_CHOICE,
      socket,
      pskCallback: () => ({ psk: key, identity: KEY_IDENTITY }),
      // There is no certificate and no name to check: the key is the proof.
      checkServerIdentity: () => undefined,
    })
  }
  const options: tls.TLSSocketOptions & Pick<tls.TlsOptions, "pskCallback"> = {
    ...TLS_CHOICE,
    isServer: true,
    pskCallback: (_socket, identity) => (identity === KEY_IDENTITY ? key : null),
  }
  return new tls.TLSSocket(socket as unknown as Socket, options)
}

/** A connection that only the two sides can read, cut into frames. */
export class SealedChannel {
  /** Resolves when the connection is gone, for whatever reason. */
  readonly closed: Promise<void>
  private readonly reader = new FrameReader()
  private readonly early: Frame[] = []
  private consumer?: (frame: Frame) => void
  private onArrival?: () => void

  private constructor(private readonly stream: tls.TLSSocket) {
    this.closed = new Promise((resolve) => stream.once("close", () => resolve()))
    stream.on("data", (piece: Buffer) => this.read(piece))
  }

  /** Seal the connection. It fails when the other side does not know the key. */
  static seal(socket: RelaySocket, seat: Seat, key: Buffer, signal: AbortSignal): Promise<SealedChannel> {
    return new Promise((resolve, reject) => {
      const stream = startTls(socket, seat, key)
      const fail = (error: Error): void => {
        signal.removeEventListener("abort", giveUp)
        stream.destroy()
        socket.destroy()
        reject(error)
      }
      const giveUp = (): void => fail(signal.reason as Error)
      signal.addEventListener("abort", giveUp, { once: true })
      // Node reports the end of the handshake as "secure" on both sides.
      stream.once("secure", () => {
        signal.removeEventListener("abort", giveUp)
        resolve(new SealedChannel(stream))
      })
      // These stay for the life of the connection: once it is sealed, they only clean up.
      socket.on("error", fail)
      stream.on("error", fail)
      stream.once("close", () => fail(new Error("the connection closed during the handshake")))
    })
  }

  private read(piece: Buffer): void {
    try {
      for (const frame of this.reader.push(piece)) {
        if (this.consumer) this.consumer(frame)
        else this.early.push(frame)
      }
    } catch {
      // Bytes that make no frame: the connection is of no use any more.
      this.destroy()
    }
    this.onArrival?.()
  }

  /** Hand every frame to the consumer, beginning with the ones that already arrived. */
  consume(consumer: (frame: Frame) => void): void {
    this.consumer = consumer
    for (const frame of this.early.splice(0)) consumer(frame)
  }

  /** The next frame, as long as nobody consumes them yet. */
  async nextFrame(signal: AbortSignal): Promise<Frame> {
    while (this.early.length === 0) {
      await new Promise<void>((resolve, reject) => {
        const giveUp = (): void => reject(signal.reason as Error)
        if (signal.aborted) giveUp()
        signal.addEventListener("abort", giveUp, { once: true })
        this.onArrival = () => {
          signal.removeEventListener("abort", giveUp)
          resolve()
        }
        void this.closed.then(() => reject(new Error("the connection closed before the other side said hello")))
      })
    }
    return this.early.shift()!
  }

  send(type: number, ...body: readonly Buffer[]): void {
    if (this.stream.writable) this.stream.write(writeFrame(type, ...body))
  }

  /** Send a last frame, then close. Resolves when the connection is gone. */
  async finish(type: number): Promise<void> {
    if (this.stream.writable) this.stream.end(writeFrame(type))
    const cut = setTimeout(() => this.destroy(), FINISH_WITHIN_MS)
    await this.closed
    clearTimeout(cut)
  }

  destroy(): void {
    this.stream.destroy()
  }

  /**
   * The secrets with which exactly these two programs find each other again after a break.
   *
   * They come from this connection and not from the phrase, so a phrase works only once.
   */
  deriveRejoinSecrets(): RoomSecrets {
    return splitSecrets(this.stream.exportKeyingMaterial(ROOM_BYTES + KEY_BYTES, REJOIN_LABEL, Buffer.alloc(0)))
  }
}
