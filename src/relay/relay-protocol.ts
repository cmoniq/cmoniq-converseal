/**
 * What a relay and a converseal program say to each other.
 *
 * This is everything the relay understands. The conversation itself passes through as sealed
 * bytes, so a relay needs no update when converseal learns something new.
 */

/** The two seats of a room: the host made the phrase up, the guest entered it. */
export type Seat = "host" | "guest"

/** The address of a seat: `/v1/rooms/<room>/<seat>`. */
export const SEAT_PATH_PATTERN = /^\/v1\/rooms\/([0-9a-f]{32})\/(host|guest)$/

/** The path of a seat below the address of a relay. */
export function seatPath(room: string, seat: Seat): string {
  return `/v1/rooms/${room}/${seat}`
}

/** The text messages of the relay. Sealed bytes always travel as binary messages. */
export const RELAY_TEXT = {
  /** From the relay to both sides: the other one is there. */
  ready: "ready",
  /**
   * From the relay, right before it closes the connection.
   *
   * A program hears of the closing itself only about ten seconds later: Cloudflare's runtime
   * holds it back for a room that may sleep. This text arrives at once.
   */
  over: "over",
  /** From a waiting program to the relay, so that the connection does not count as idle. */
  ping: "ping",
  /** The answer to a ping. */
  pong: "pong",
} as const

/** The codes a relay closes a connection with. Codes from 4000 are free for applications. */
export const RELAY_CLOSE = {
  /** The same seat was taken again, by the same program after a break. */
  replaced: 4001,
  /** A guest came and no host is waiting. */
  nobodyWaiting: 4004,
  /** A guest came and the room already has one. */
  taken: 4009,
  /** The other side is gone. */
  otherSideLeft: 4010,
  /** This address joined too often within a minute. */
  tooManyJoins: 4029,
  /** The message was larger than the relay passes on. */
  tooLarge: 1009,
} as const

/** The largest message a relay passes on. Programs send far smaller ones. */
export const MAX_RELAY_MESSAGE_BYTES = 1024 * 1024
