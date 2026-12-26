import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { test, type TestContext } from "node:test"
import { FRAME, FrameReader, MAX_FRAME_BYTES, writeFrame } from "../src/link/frames.js"
import { openChannel, OtherVersionError, type OpenChannel } from "../src/link/open-channel.js"
import { RelayError, takeSeat } from "../src/link/relay-socket.js"
import { SealedChannel } from "../src/link/sealed-channel.js"
import { SteadyLink, type LinkEnd, type LinkHandlers } from "../src/link/steady-link.js"
import { createPhrase, derivePhraseSecrets, type RoomSecrets } from "../src/phrase.js"
import type { Seat } from "../src/relay/relay-protocol.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { TEST_TIMING, until } from "./two-programs.js"

const never = new AbortController().signal

/** A relay that is gone after the test. An open one would keep a test that fails from ever ending. */
async function startRelay(t: TestContext): Promise<StandInRelay> {
  const relay = await startStandInRelay()
  t.after(() => relay.close())
  return relay
}

/** One side of a link, with everything it heard. */
class Side {
  link!: SteadyLink
  readonly notes: unknown[] = []
  readonly pieces: Buffer[] = []
  readonly events: string[] = []
  readonly ended: Promise<LinkEnd>
  private tellEnd!: (reason: LinkEnd) => void

  constructor() {
    this.ended = new Promise((resolve) => (this.tellEnd = resolve))
  }

  readonly handlers: LinkHandlers = {
    onNote: (note) => {
      if ((note as { bad?: boolean }).bad) throw new Error("not a note of converseal")
      this.notes.push(note)
    },
    onFileData: (_file, bytes) => void this.pieces.push(Buffer.from(bytes)),
    onInterrupted: () => void this.events.push("interrupted"),
    onRestored: () => void this.events.push("restored"),
    onEnded: (reason) => {
      this.events.push(reason)
      this.tellEnd(reason)
    },
  }
}

function open(relay: StandInRelay, seat: Seat, secrets: RoomSecrets, received = 0, signal = never): Promise<OpenChannel> {
  return openChannel({ relay: relay.address, seat, secrets, received, signal })
}

/** The guest may only come once the host waits. */
function openBoth(relay: StandInRelay, secrets: RoomSecrets, guestSecrets = secrets): Promise<[OpenChannel, OpenChannel]> {
  let hostWaits!: () => void
  const guest = new Promise<void>((resolve) => (hostWaits = resolve)).then(() => open(relay, "guest", guestSecrets))
  const host = openChannel({ relay: relay.address, seat: "host", secrets, received: 0, signal: never, onWaiting: hostWaits })
  return Promise.all([host, guest])
}

async function linkBoth(relay: StandInRelay, timing = TEST_TIMING): Promise<[Side, Side]> {
  const [hostChannel, guestChannel] = await openBoth(relay, await derivePhraseSecrets(createPhrase()))
  const [host, guest] = [new Side(), new Side()]
  const reopen =
    (seat: Seat) =>
    (secrets: RoomSecrets, received: number, signal: AbortSignal): Promise<OpenChannel> =>
      open(relay, seat, secrets, received, signal)
  host.link = new SteadyLink({ reopen: reopen("host"), handlers: host.handlers, timing })
  guest.link = new SteadyLink({ reopen: reopen("guest"), handlers: guest.handlers, timing })
  host.link.start(hostChannel)
  guest.link.start(guestChannel)
  return [host, guest]
}

test("frames survive being cut into arbitrary pieces, and an oversized one is refused", () => {
  const frames = [writeFrame(FRAME.ping), writeFrame(FRAME.note, Buffer.from("four"), Buffer.from("teen")), writeFrame(FRAME.ack, Buffer.alloc(4))]
  const stream = Buffer.concat(frames)
  for (const size of [1, 3, 7, stream.length]) {
    const reader = new FrameReader()
    const read = []
    for (let start = 0; start < stream.length; start += size) read.push(...reader.push(stream.subarray(start, start + size)))
    assert.deepEqual(read.map(({ type }) => type), [FRAME.ping, FRAME.note, FRAME.ack])
    assert.equal(read[1]!.body.toString(), "fourteen")
  }
  const oversized = Buffer.alloc(4)
  oversized.writeUInt32BE(MAX_FRAME_BYTES + 1)
  assert.throws(() => new FrameReader().push(oversized), /is not allowed/)
})

test("two programs with the same phrase talk, and the relay sees neither text nor phrase", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay)
  host.link.sendNote({ text: "the build fails with ENOENT" })
  await until(() => guest.notes.length === 1)
  guest.link.sendNote({ text: "which folder is missing?" })
  await until(() => host.notes.length === 1)
  assert.deepEqual(guest.notes, [{ text: "the build fails with ENOENT" }])
  assert.deepEqual(host.notes, [{ text: "which folder is missing?" }])
  const seen = Buffer.concat(relay.seen)
  assert.ok(seen.length > 0)
  for (const secret of ["ENOENT", "folder", "text", "received"]) assert.equal(seen.includes(secret), false, secret)
  await host.link.end()
  assert.equal(await guest.ended, "friend-ended")
  assert.equal(await host.ended, "you-ended")
})

test("somebody who knows the room but not the key gets no connection", async (t) => {
  const relay = await startRelay(t)
  const secrets = await derivePhraseSecrets(createPhrase())
  await assert.rejects(openBoth(relay, secrets, { room: secrets.room, key: randomBytes(32) }))
})

test("a phrase that nobody waits for is named as such", async (t) => {
  const relay = await startRelay(t)
  const secrets = await derivePhraseSecrets(createPhrase())
  await assert.rejects(open(relay, "guest", secrets), (error) => error instanceof RelayError && error.trouble === "nobody-waiting")
  await relay.close()
  await assert.rejects(open(relay, "guest", secrets), (error) => error instanceof RelayError && error.trouble === "unreachable")
})

test("a file of 50 MB arrives intact although the connection is cut three times on the way", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay)
  const piece = 256 * 1024
  const total = 200
  const sent = createHash("sha256")
  for (let index = 0; index < total; index += 1) {
    const bytes = randomBytes(piece)
    sent.update(bytes)
    await host.link.sendFileData(1, bytes)
    if (index === 40) relay.cut("host")
    if (index === 90) relay.cut("guest")
    if (index === 140) relay.cut()
    if (index === 91) guest.link.sendNote({ text: "still there?" })
  }
  await until(() => guest.pieces.length >= total)
  await until(() => host.notes.length === 1)
  const arrived = createHash("sha256")
  for (const bytes of guest.pieces) arrived.update(bytes)
  assert.equal(guest.pieces.length, total)
  assert.equal(arrived.digest("hex"), sent.digest("hex"))
  assert.deepEqual(host.notes, [{ text: "still there?" }])
  assert.equal(host.events.filter((event) => event === "restored").length, 3)
  await host.link.end()
})

test("while nobody says anything, both sides ask whether the other one is still there", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay)
  const seen = relay.seen.length
  const questionsAndAnswers = 4
  await until(() => relay.seen.length >= seen + questionsAndAnswers)
  assert.deepEqual([host.events, guest.events], [[], []])
  await host.link.end()
})

test("a connection that dies silently is noticed and comes back", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay, { ...TEST_TIMING, brokenAfterMs: 240 })
  relay.setSilent(true)
  host.link.sendNote({ text: "said into the void" })
  await until(() => host.events.includes("interrupted"))
  relay.setSilent(false)
  await until(() => guest.notes.length === 1)
  assert.deepEqual(guest.notes, [{ text: "said into the void" }])
  await guest.link.end()
  assert.equal(await host.ended, "friend-ended")
})

test("a break that lasts too long ends the link", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay, { ...TEST_TIMING, giveUpAfterMs: 300 })
  await relay.close()
  assert.deepEqual(await Promise.all([host.ended, guest.ended]), ["lost", "lost"])
  await assert.rejects(host.link.sendFileData(1, Buffer.from("late")), /the conversation is over/)
})

test("a note that no converseal program sends ends the link", async (t) => {
  const relay = await startRelay(t)
  const [host, guest] = await linkBoth(relay)
  host.link.sendNote({ bad: true })
  assert.equal(await guest.ended, "broken-rules")
  await host.link.end()
})

test("a phrase works once: after the first meeting it leads nowhere", async (t) => {
  const relay = await startRelay(t)
  const secrets = await derivePhraseSecrets(createPhrase())
  const [host, guest] = await openBoth(relay, secrets)
  await assert.rejects(open(relay, "guest", secrets), (error) => error instanceof RelayError && error.trouble === "taken")
  assert.deepEqual(host.rejoin, guest.rejoin)
  assert.notEqual(host.rejoin.room, secrets.room)
  host.channel.destroy()
  await guest.channel.closed
  await assert.rejects(open(relay, "guest", secrets), (error) => error instanceof RelayError && error.trouble === "nobody-waiting")
})

test("programs of different versions say so instead of misunderstanding each other", async (t) => {
  const relay = await startRelay(t)
  const secrets = await derivePhraseSecrets(createPhrase())
  const newer = async (): Promise<void> => {
    const socket = await takeSeat({ relay: relay.address, room: secrets.room, seat: "guest", signal: never })
    const channel = await SealedChannel.seal(socket, "guest", secrets.key, never)
    channel.send(FRAME.hello, Buffer.from(JSON.stringify({ version: 2, received: 0, can: [] })))
  }
  await assert.rejects(
    openChannel({ relay: relay.address, seat: "host", secrets, received: 0, signal: never, onWaiting: () => void newer() }),
    (error) => error instanceof OtherVersionError && error.theirs === 2,
  )
})
