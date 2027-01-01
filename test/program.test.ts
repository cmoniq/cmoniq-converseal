import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { after, before, test } from "node:test"
import type { FileItem } from "../src/conversation/items.js"
import { deleteLeftoverFiles } from "../src/conversation/session-files.js"
import type { AgentAccess } from "../src/program/program.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { claude, makeProgram, makeTestFolder, meetByPhrase, type TestProgram } from "./two-programs.js"

const folder = makeTestFolder()
let relay: StandInRelay
before(async () => {
  relay = await startStandInRelay()
})
after(() => relay.close())

const meet = (): ReturnType<typeof meetByPhrase> => meetByPhrase(relay.address, folder)

function accessOf({ program }: TestProgram): AgentAccess {
  assert.ok(program.forAgents)
  return program.forAgents
}

test("two people meet with a phrase, talk, and nothing is left when one of them ends it", async () => {
  const { host, guest, phrase } = await meet()
  assert.match(phrase, /^([a-z]+ ){5}[a-z]+$/)
  assert.deepEqual(guest.program.state.phase, { name: "open", interrupted: false })
  await host.program.say("can you see this?")
  await guest.until(() => guest.program.items.length === 1)
  assert.deepEqual(await guest.program.say("yes"), { added: true, number: 2 })
  assert.deepEqual(await guest.program.sendChosenFile([Buffer.from("notes")] as unknown as AsyncIterable<Buffer>, "notes.txt"), {
    added: true,
    number: 3,
  })
  await host.until(() => (host.program.items[2] as FileItem | undefined)?.file.state === "complete")
  const arrived = (host.program.items[2] as FileItem).file.path!
  assert.equal(readFileSync(arrived, "utf8"), "notes")
  if (process.platform !== "win32") {
    assert.equal(statSync(arrived).mode & 0o777, 0o600, "other users of the computer can't read it")
    assert.equal(statSync(join(arrived, "..")).mode & 0o777, 0o700)
  }

  await guest.program.leave()
  await host.until(() => {
    const { phase } = host.program.state
    return phase.name === "ended" && phase.filesDeleted !== undefined
  })
  assert.deepEqual(host.program.state.phase, { name: "ended", because: "Your friend ended the conversation.", filesDeleted: true })
  assert.deepEqual(guest.program.state.phase, { name: "ended", because: "You ended the conversation.", filesDeleted: true })
  for (const { program, filesFolder, logged } of [host, guest]) {
    assert.deepEqual(readdirSync(filesFolder), [])
    assert.deepEqual(program.items, [])
    assert.equal(program.forAgents, undefined, "agents have nothing to use any more")
    for (const secret of ["can you see this", "notes", ...phrase.split(" ")]) {
      assert.equal(logged.some((line) => line.includes(secret)), false, `the log does not contain "${secret}"`)
    }
    assert.ok(logged.some((line) => line.includes('"messages":2,"files":1')))
  }
  host.program.reset()
  assert.deepEqual(host.program.state.phase, { name: "start" })
})

test("a file of an agent leaves only after the click of its own user, and the agent hears the answer", async () => {
  const { host, guest } = await meet()
  const access = accessOf(host)
  const path = join(folder, "build.log")
  writeFileSync(path, "error: ENOENT")
  await access.offerFile(claude, path, "the full log")
  await access.offerFile(claude, path)
  await access.say(claude, "I have offered the log.")
  await guest.until(() => guest.program.items.length === 1)
  const [first, second] = host.program.state.waitingFiles
  assert.deepEqual([first?.reason, first?.source, first?.file.size], ["the full log", path, 13])
  assert.deepEqual(guest.program.state.waitingFiles, [], "the friend does not see what waits")
  assert.equal(guest.program.items.some(({ kind }) => kind === "file"), false)

  await host.program.answerWaitingFile(first!.id, false)
  await host.program.answerWaitingFile(second!.id, true)
  assert.equal(await host.program.answerWaitingFile(second!.id, true), undefined, "a second click does nothing")
  await guest.until(() => (guest.program.items[1] as FileItem | undefined)?.file.state === "complete")
  assert.deepEqual(guest.program.items[1]!.author, { side: "friend", agent: "Claude Code" })
  assert.equal(guest.program.items.length, 2)
  await host.until(() => (host.program.items[1] as FileItem).file.state === "complete")
  const answers = access.feed.read(claude, 0).entries.filter((entry) => "event" in entry)
  assert.deepEqual(answers, [
    { event: "Your user decided not to send build.log." },
    { event: "Your user agreed. build.log was sent.", number: 2 },
  ])
  await host.program.leave()
})

test("while the connection is away nothing is lost, and an agent's file goes back to waiting (WF-CVS-02)", async () => {
  const { host, guest } = await meet()
  const access = accessOf(host)
  const path = join(folder, "report.md")
  writeFileSync(path, "report")
  const { id } = await access.offerFile(claude, path)
  relay.cut()
  await host.until(() => {
    const { phase } = host.program.state
    return phase.name === "open" && phase.interrupted
  })
  assert.deepEqual(await host.program.say("hello?"), { added: false, why: "interrupted" })
  assert.deepEqual(await host.program.answerWaitingFile(id, true), { added: false, why: "interrupted" })
  assert.equal(host.program.state.waitingFiles.length, 1)
  await host.until(() => {
    const { phase } = host.program.state
    return phase.name === "open" && !phase.interrupted
  })
  assert.deepEqual(await host.program.answerWaitingFile(id, true), { added: true, number: 1 })
  await guest.until(() => guest.program.items.length === 1)
  await host.program.leave()
})

test("a person reads in plain words why no conversation came about", async () => {
  const guest = makeProgram(relay.address, folder)
  const problems: [string, RegExp][] = [
    ["acid yelow", /^"yelow" is not a word that converseal uses\. Did you mean "[a-z]+"\? Compare the words/],
    ["acid acorn", /^A phrase has 6 words, and you entered 2\. Copy the whole phrase/],
    ["acid acorn acre acts afar affix", /^Nobody is waiting with this phrase\. .* ask your friend for a new one\.$/],
  ]
  for (const [phrase, problem] of problems) {
    await guest.program.joinConversation(phrase)
    const { phase } = guest.program.state
    assert.ok(phase.name === "start" && phase.problem)
    assert.match(phase.problem, problem)
  }
  assert.equal(guest.logged.some((line) => line.includes("yelow")), false, "the log does not repeat what was entered")
  const offline = makeProgram(new URL("ws://127.0.0.1:9"), folder)
  await offline.program.startConversation()
  const { phase } = offline.program.state
  assert.ok(phase.name === "start" && phase.problem)
  assert.match(phase.problem, /^The relay 127\.0\.0\.1:9 can't be reached\./)
})

test("waiting can be given up, and only one attempt runs at a time", async () => {
  const host = makeProgram(relay.address, folder)
  const started = host.program.startConversation()
  await host.program.startConversation()
  await host.until(() => host.program.state.phase.name === "waiting")
  await host.program.leave()
  await started
  assert.deepEqual(host.program.state.phase, { name: "start" })
  assert.equal(host.events.filter((event) => event.type === "state" && event.state.phase.name === "waiting").length, 1)
})

test("what a crash left behind is deleted at the next start, and nothing else", async () => {
  const files = join(folder, "leftovers")
  mkdirSync(join(files, "conversation-0123456789abcdef"), { recursive: true })
  writeFileSync(join(files, "conversation-0123456789abcdef", "1-secret.txt"), "secret")
  mkdirSync(join(files, "my-own-folder"))
  assert.deepEqual(await deleteLeftoverFiles(files), { deleted: 1, kept: 0 })
  assert.deepEqual(readdirSync(files), ["my-own-folder"])
  assert.deepEqual(await deleteLeftoverFiles(join(folder, "not-there")), { deleted: 0, kept: 0 })
  assert.equal(existsSync(join(folder, "not-there")), false)
})

const isWindows = process.platform === "win32"
const needsObstacle = { skip: !isWindows && process.getuid?.() === 0 ? "nothing keeps root from deleting a folder" : false }

/** Keep a folder from being deleted, in the way that happens on this system. Letting go twice does no harm. */
async function holdFolder(folder: string): Promise<{ cause: string; letGo(): Promise<void> }> {
  if (!isWindows) {
    chmodSync(folder, 0o500)
    return { cause: "EACCES", letGo: async () => void (existsSync(folder) && chmodSync(folder, 0o700)) }
  }
  // Windows keeps a folder in which a program runs, for example the shell of an agent.
  const inside = join(folder, "unpacked")
  mkdirSync(inside)
  const holder = spawn(process.execPath, ["-e", "console.log('here'); setInterval(() => {}, 1_000)"], { cwd: inside, stdio: ["ignore", "pipe", "ignore"] })
  const exited = once(holder, "exit")
  await once(holder.stdout, "data")
  const letGo = async (): Promise<void> => {
    holder.kill()
    await exited
  }
  return { cause: "EBUSY", letGo }
}

test("a folder that can't be deleted is reported soon, and the next start tries again", needsObstacle, async (t) => {
  const { host, guest } = await meet()
  await guest.program.sendChosenFile([Buffer.from("notes")] as unknown as AsyncIterable<Buffer>, "notes.txt")
  await host.until(() => (host.program.items[0] as FileItem | undefined)?.file.state === "complete")
  const { cause, letGo } = await holdFolder(dirname((host.program.items[0] as FileItem).file.path!))
  t.after(letGo)
  const startedAt = Date.now()
  await host.program.leave()
  const waited = Date.now() - startedAt
  assert.ok(waited < 10_000, `whoever ends converseal waits for this, and it took ${waited} ms`)
  assert.deepEqual(host.program.state.phase, { name: "ended", because: "You ended the conversation.", filesDeleted: false })
  assert.ok(host.logged.some((line) => line.includes(`"cause":"${cause}"`)))
  assert.equal(host.logged.some((line) => line.includes("notes")), false, "the log does not name the file")
  assert.deepEqual(await deleteLeftoverFiles(host.filesFolder), { deleted: 0, kept: 1 })
  await letGo()
  assert.deepEqual(await deleteLeftoverFiles(host.filesFolder), { deleted: 1, kept: 0 })
})

test("the windows can talk to each other, and no agent hears of it", async () => {
  const { host, guest } = await meet()
  host.program.sendWindowMessage("screen", { offer: "sdp" })
  await guest.until(() => guest.events.some(({ type }) => type === "window-message"))
  assert.deepEqual(guest.events.find(({ type }) => type === "window-message"), {
    type: "window-message",
    topic: "screen",
    data: { offer: "sdp" },
  })
  assert.deepEqual(accessOf(guest).feed.read(claude, 0).entries, [])
  await host.program.leave()
})
