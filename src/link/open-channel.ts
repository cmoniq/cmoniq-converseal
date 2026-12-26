import { parseForeignJson } from "../parse-foreign-json.js"
import type { RoomSecrets } from "../phrase.js"
import { FRAME } from "./frames.js"
import { takeSeat, type SeatRequest } from "./relay-socket.js"
import { SealedChannel } from "./sealed-channel.js"

/** The version of what the two programs say to each other. Different versions don't talk. */
export const LINK_VERSION = 1

/** How long the handshake may take once both sides are in the room. */
const HANDSHAKE_WITHIN_MS = 20_000

/** The first thing both sides say on every connection. */
export interface Greeting {
  readonly version: number
  /** The number of the last numbered frame that arrived here: everything after it is sent again. */
  readonly received: number
  /** What this program can do beyond version 1. A later version announces screen sharing here. */
  readonly can: readonly string[]
}

export interface OpenChannel {
  readonly channel: SealedChannel
  /** What the other side said first. */
  readonly greeting: Greeting
  /** The secrets for coming back after a break. */
  readonly rejoin: RoomSecrets
}

/** The other side runs a version that this one cannot talk to. */
export class OtherVersionError extends Error {
  constructor(readonly theirs: number) {
    super(`the other side speaks version ${theirs}, this program speaks version ${LINK_VERSION}`)
    this.name = "OtherVersionError"
  }
}

export interface ChannelRequest extends Omit<SeatRequest, "room"> {
  readonly secrets: RoomSecrets
  /** The number of the last numbered frame that arrived here, 0 at the beginning. */
  readonly received: number
  readonly can?: readonly string[]
}

function readGreeting(body: Buffer): Greeting {
  const { version, received, can } = parseForeignJson(body.toString("utf8")) as Partial<Greeting>
  if (typeof version !== "number") throw new Error("the greeting names no version")
  if (version !== LINK_VERSION) throw new OtherVersionError(version)
  if (!Number.isInteger(received) || !Array.isArray(can)) throw new Error("the greeting is incomplete")
  return { version, received: received!, can: can.filter((entry) => typeof entry === "string") }
}

/** Meet the other side in a room, seal the connection and greet each other. */
export async function openChannel(request: ChannelRequest): Promise<OpenChannel> {
  const { secrets, received, can = [], seat, signal } = request
  const socket = await takeSeat({ ...request, room: secrets.room })
  const handshake = AbortSignal.any([signal, AbortSignal.timeout(HANDSHAKE_WITHIN_MS)])
  const channel = await SealedChannel.seal(socket, seat, secrets.key, handshake)
  try {
    const mine: Greeting = { version: LINK_VERSION, received, can }
    channel.send(FRAME.hello, Buffer.from(JSON.stringify(mine)))
    const first = await channel.nextFrame(handshake)
    if (first.type !== FRAME.hello) throw new Error(`expected a greeting, got a frame of type ${first.type}`)
    return { channel, greeting: readGreeting(first.body), rejoin: channel.deriveRejoinSecrets() }
  } catch (error) {
    channel.destroy()
    throw error
  }
}
