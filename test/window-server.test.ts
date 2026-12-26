import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { after, before, test, type TestContext } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { openAgentDoor } from "../src/agents/agent-door.js"
import { MAX_FILE_BYTES } from "../src/limits.js"
import { createKey } from "../src/local-server.js"
import type { WindowOutcome } from "../src/window/window-protocol.js"
import { WindowServer } from "../src/window/window-server.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { StandInWindow } from "./stand-in-window.js"
import { claude, makeProgram, makeTestFolder, meetByPhrase, until, type TestProgram } from "./two-programs.js"

const PAGE_FOLDER = fileURLToPath(new URL("../page", import.meta.url))
const NO_PROGRAMS = { list: () => [], setUp: () => undefined }
const NO_COMPANION = { state: { name: "off" }, place: { folder: "/project", canReadFiles: true }, stop: () => undefined, subscribe: () => undefined } as const
const NO_CHECKS = { list: () => [], run: () => Promise.resolve() }
const COME_BACK_WITHIN_MS = 150
const log = { warn: () => undefined }

const folder = makeTestFolder()
let relay: StandInRelay
before(async () => {
  relay = await startStandInRelay()
})
after(() => relay.close())

/** Serve the windows of a program until the test is over. */
async function serveWindows(t: TestContext, { program }: TestProgram): Promise<{ windows: WindowServer; wasClosed: () => boolean }> {
  let closed = false
  const onClosed = (): void => void (closed = true)
  const windows = await WindowServer.start({ program, pageFolder: PAGE_FOLDER, agentPrograms: NO_PROGRAMS, companion: NO_COMPANION, checks: NO_CHECKS, startCommand: { command: "converseal", needsPackageFile: true }, log, onClosed, comeBackWithinMs: COME_BACK_WITHIN_MS })
  t.after(async () => {
    await program.leave()
    await windows.close()
  })
  return { windows, wasClosed: () => closed }
}

test("an address opens one window: its code works once, and nothing answers without the key", async (t) => {
  const { windows } = await serveWindows(t, makeProgram(relay.address, folder))
  const address = windows.createAddress()
  const { origin, hash } = new URL(address)
  const enter = (code: string): Promise<Response> => fetch(`${origin}/api/enter`, { method: "POST", body: JSON.stringify({ code }) })
  assert.equal((await enter("guessed")).status, 403)
  assert.equal((await enter(hash.slice(1))).status, 200)
  assert.equal((await enter(hash.slice(1))).status, 403, "whoever comes second gets nothing")
  const calls = ["GET /api/events", "GET /api/file?number=1", "GET /api/waiting-file?id=1"]
  for (const path of ["start", "join", "leave", "reset", "say", "files?name=a", "answer", "go-on", "window-message", "goodbye"]) calls.push(`POST /api/${path}`)
  for (const name of calls) {
    const [method, path] = name.split(" ")
    assert.equal((await fetch(origin + path, { method })).status, 401, name)
  }
})

test("the page may load nothing from elsewhere, and only its own files are served", async (t) => {
  const { windows } = await serveWindows(t, makeProgram(relay.address, folder))
  const { origin } = new URL(windows.createAddress())
  const page = await fetch(origin)
  assert.match(await page.text(), /<title>converseal<\/title>/)
  assert.match(page.headers.get("content-security-policy")!, /^default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'/)
  assert.equal(page.headers.get("cache-control"), "no-store")
  assert.equal((await fetch(`${origin}/main.js`)).headers.get("content-type"), "text/javascript; charset=utf-8")
  const icon = await fetch(`${origin}/icon.svg`)
  assert.equal(icon.headers.get("content-type"), "image/svg+xml")
  assert.match(await icon.text(), /aria-label="Converseal \(boxed\)"/, "the window shows the approved brand mark")
  for (const path of ["/package.json", "/..%2f..%2fpackage.json", "/src/cli.js", "/index.html"]) assert.equal((await fetch(origin + path)).status, 404, path)
})

test("the key of the agents opens nothing of the window, and their entrance knows no such call", async (t) => {
  const host = makeProgram(relay.address, folder)
  const { windows } = await serveWindows(t, host)
  const { origin } = new URL(windows.createAddress())
  const agentKey = createKey()
  const door = await openAgentDoor(host.program, agentKey, log)
  t.after(() => door.close())
  for (const path of ["start", "join", "leave", "answer", "go-on"]) {
    const init = { method: "POST", headers: { "X-Converseal-Key": agentKey }, body: "{}" }
    assert.equal((await fetch(`${origin}/api/${path}`, init)).status, 401, `/api/${path} at the window`)
    for (const call of [`/${path}`, `/api/${path}`]) assert.equal((await fetch(door.origin + call, init)).status, 404, `${call} at the door`)
  }
})

test("a window learns everything through one stream, up to the end of the program", async (t) => {
  const { host, guest } = await meetByPhrase(relay.address, folder)
  await guest.program.say("before the window was open")
  await host.until(() => host.program.items.length === 1)
  const { windows } = await serveWindows(t, host)
  const window = await StandInWindow.open(windows.createAddress())
  const [hello] = window.events
  assert.ok(hello?.type === "hello")
  assert.deepEqual(hello.limits, { messageCharacters: 8_000, fileBytes: 50 * 1024 * 1024, agentMessagesInARow: 20 })
  assert.deepEqual([hello.state.phase, hello.items.length], [{ name: "open", interrupted: false }, 1])

  assert.deepEqual(await (await window.call("POST /api/say", JSON.stringify({ text: "hi" }))).json(), { added: true, number: 2 })
  await until(() => window.events.some((event) => event.type === "item" && event.item.number === 2))
  assert.deepEqual(await (await window.call("POST /api/say", JSON.stringify({ text: "x".repeat(8_001) }))).json(), { added: false, why: "too-long" })
  await window.call("POST /api/leave")
  await until(() => window.events.some((event) => event.type === "state" && event.state.phase.name === "ended"))
  await windows.close()
  await until(() => window.events.at(-1)?.type === "stopped")
})

test("a file of exactly 50 MB is sent and a larger one is refused", async (t) => {
  const { host, guest } = await meetByPhrase(relay.address, folder)
  const { windows } = await serveWindows(t, host)
  const window = await StandInWindow.open(windows.createAddress())
  const send = async (size: number): Promise<WindowOutcome> => (await window.call("POST /api/files?name=big.bin", Buffer.alloc(size, 7))).json() as Promise<WindowOutcome>
  assert.deepEqual(await send(MAX_FILE_BYTES + 1), { added: false, why: "too-large" })
  assert.deepEqual(await send(MAX_FILE_BYTES), { added: true, number: 1 })
  await guest.until(() => guest.program.items.some((item) => item.kind === "file" && item.file.state === "complete"))
})

test("a window gets the files of the conversation, of the waiting agents, and no others", async (t) => {
  const { host, guest } = await meetByPhrase(relay.address, folder)
  const { windows } = await serveWindows(t, host)
  const window = await StandInWindow.open(windows.createAddress())
  const path = join(folder, "page.html")
  writeFileSync(path, "<script>alert(1)</script>")
  const { id } = await host.program.forAgents!.offerFile(claude, path)
  const waiting = await window.call(`GET /api/waiting-file?id=${id}&bytes=7`)
  assert.equal(await waiting.text(), "<script")
  assert.equal(waiting.headers.get("content-type"), "application/octet-stream", "a page inside a file is never shown as a page")
  assert.equal(waiting.headers.get("x-content-type-options"), "nosniff")

  assert.deepEqual(await (await window.call("POST /api/answer", JSON.stringify({ id, send: true }))).json(), { added: true, number: 1 })
  await guest.until(() => guest.program.items.length === 1)
  assert.equal((await window.call(`GET /api/waiting-file?id=${id}`)).status, 404, "it waits no longer")
  assert.equal(await (await window.call("GET /api/file?number=1")).text(), "<script>alert(1)</script>")
  await host.program.say("a message is no file")
  assert.equal((await window.call("GET /api/file?number=2")).status, 404)
  await host.program.leave()
  assert.equal((await window.call("GET /api/file?number=1")).status, 404, "nothing is left after the end")
})

test("loading the page again keeps converseal running, closing the window ends it", async (t) => {
  const { windows, wasClosed } = await serveWindows(t, makeProgram(relay.address, folder))
  const window = await StandInWindow.open(windows.createAddress())
  const second = await StandInWindow.open(windows.createAddress())
  await second.close()
  await sleep(COME_BACK_WITHIN_MS * 2)
  assert.equal(wasClosed(), false, "the first window is still open")
  await window.close()
  const reloaded = await StandInWindow.open(windows.createAddress())
  await sleep(COME_BACK_WITHIN_MS * 2)
  assert.equal(wasClosed(), false, "the window came back")
  await reloaded.close()
  await until(() => wasClosed())
})
