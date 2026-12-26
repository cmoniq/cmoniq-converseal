import assert from "node:assert/strict"
import { after, before, test } from "node:test"
import { MAX_RELAY_MESSAGE_BYTES, RELAY_CLOSE, seatPath, type Seat } from "../src/relay/relay-protocol.js"
import { newRoom, startStandInRelay, startTestRelay } from "./stand-in-relay.js"

let relay: Awaited<ReturnType<typeof startTestRelay>>
before(async () => {
  relay = await startTestRelay()
})
after(() => relay.close())

/** A bare WebSocket client: these tests ask the relay, not converseal. */
interface Client {
  readonly socket: WebSocket
  readonly texts: string[]
  readonly pieces: Buffer[]
  readonly closed: Promise<number>
  next(): Promise<string | Buffer>
}

async function join(room: string, seat: Seat, address: URL = relay.address): Promise<Client> {
  const socket = new WebSocket(new URL(seatPath(room, seat), address))
  socket.binaryType = "arraybuffer"
  const texts: string[] = []
  const pieces: Buffer[] = []
  const arrived: (string | Buffer)[] = []
  let wake: (() => void) | undefined
  socket.addEventListener("message", ({ data }) => {
    const message = typeof data === "string" ? data : Buffer.from(data as ArrayBuffer)
    if (typeof message === "string") texts.push(message)
    else pieces.push(message)
    arrived.push(message)
    wake?.()
  })
  const closed = new Promise<number>((resolve) => socket.addEventListener("close", ({ code }) => resolve(code)))
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve())
    socket.addEventListener("error", () => reject(new Error("the relay did not accept the connection")))
  })
  const next = async (): Promise<string | Buffer> => {
    while (arrived.length === 0) await new Promise<void>((resolve) => (wake = resolve))
    return arrived.shift()!
  }
  return { socket, texts, pieces, closed, next }
}

test("a host and a guest hear that the other one is there, and bytes pass both ways", async () => {
  const room = newRoom()
  const host = await join(room, "host")
  const guest = await join(room, "guest")
  assert.equal(await host.next(), "ready")
  assert.equal(await guest.next(), "ready")
  host.socket.send(new Uint8Array([1, 2, 3]))
  assert.deepEqual(await guest.next(), Buffer.from([1, 2, 3]))
  guest.socket.send(new Uint8Array([4]))
  assert.deepEqual(await host.next(), Buffer.from([4]))
  host.socket.close()
  assert.equal(await guest.closed, RELAY_CLOSE.otherSideLeft)
})

test("a guest is refused when nobody waits, and a third person when the room is full", async () => {
  const empty = await join(newRoom(), "guest")
  assert.equal(await empty.closed, RELAY_CLOSE.nobodyWaiting)

  const room = newRoom()
  const host = await join(room, "host")
  const guest = await join(room, "guest")
  await guest.next()
  const third = await join(room, "guest")
  assert.equal(await third.closed, RELAY_CLOSE.taken)
  assert.equal(third.pieces.length, 0)
  host.socket.send(new Uint8Array([9]))
  assert.deepEqual(await guest.next(), Buffer.from([9]), "the first guest is not disturbed")
  host.socket.close()
})

test("a host who comes again replaces the lost connection, and the next guest is welcome", async () => {
  const room = newRoom()
  const lost = await join(room, "host")
  const lostGuest = await join(room, "guest")
  await lostGuest.next()
  const host = await join(room, "host")
  assert.equal(await lost.next(), "ready")
  assert.equal(await lost.next(), "over")
  assert.equal(await lostGuest.next(), "over")
  const guest = await join(room, "guest")
  assert.equal(await guest.next(), "ready")
  assert.equal(await host.next(), "ready")
  host.socket.close()
})

test("rooms do not hear each other, and a ping is answered without waking anybody", async () => {
  const [left, right] = [newRoom(), newRoom()]
  const leftHost = await join(left, "host")
  const rightHost = await join(right, "host")
  const leftGuest = await join(left, "guest")
  await leftHost.next()
  await leftGuest.next()
  rightHost.socket.send("ping")
  assert.equal(await rightHost.next(), "pong")
  leftGuest.socket.send(new Uint8Array([7]))
  assert.deepEqual(await leftHost.next(), Buffer.from([7]))
  assert.deepEqual(rightHost.pieces, [])
  leftHost.socket.close()
  rightHost.socket.close()
})

test("a message that is too large closes the connection of its sender", async () => {
  const room = newRoom()
  const host = await join(room, "host")
  const guest = await join(room, "guest")
  await guest.next()
  await host.next()
  host.socket.send(new Uint8Array(MAX_RELAY_MESSAGE_BYTES))
  assert.equal((await guest.next()).length, MAX_RELAY_MESSAGE_BYTES)
  host.socket.send(new Uint8Array(MAX_RELAY_MESSAGE_BYTES + 1))
  assert.equal(await host.next(), "over")
  assert.equal(await guest.next(), "over")
})

test("anything that is not a seat gets a plain answer", async () => {
  const base = relay.address.href.replace(/^ws/, "http")
  assert.match(await (await fetch(base)).text(), /cannot read them/)
  assert.equal((await fetch(new URL("/v1/rooms/short/host", base))).status, 404)
  assert.equal((await fetch(new URL(seatPath(newRoom(), "host"), base))).status, 426)
})

test("an address that joins too often is turned away", async () => {
  const limited = await startStandInRelay({ joinLimit: 1 })
  const first = await join(newRoom(), "host", limited.address)
  const second = await join(newRoom(), "host", limited.address)
  assert.equal(await second.closed, RELAY_CLOSE.tooManyJoins)
  first.socket.close()
  await limited.close()
})
