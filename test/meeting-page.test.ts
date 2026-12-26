import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { PHRASE_WORD_LIST } from "../src/phrase-words.js"
import type { AgentProgram } from "../src/window/window-protocol.js"
import { meetInWindows, NARROW, openRoom, options, sitDown } from "./people-at-windows.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const FAKE_CLAUDE = fileURLToPath(new URL("../../test/fake-claude.mjs", import.meta.url))

const room = openRoom()

test("the invitation tells the friend everything, and pasted anywhere it fills in the six words", options, async (t) => {
  const [me, friend] = await Promise.all([sitDown(t, room, "claude-code"), sitDown(t, room, "codex")])
  await me.page.getByRole("button", { name: "Invite a friend" }).click()
  await me.page.getByRole("button", { name: "Copy the invitation" }).click()
  await me.page.getByText("Copied. Send the invitation to your friend.").waitFor()
  // The clipboard of Windows ends its lines with \r\n.
  const invitation = (await me.page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n")
  const phrase = (await me.page.locator("#phrase-shown").textContent())!.trim()
  for (const part of ["Install converseal from the package file", "\n   converseal\n", "Command Prompt", "Node.js 22 or newer", "What may ask you for permission", "before each of the four converseal tools", `\n${phrase}\n`]) assert.ok(invitation.includes(part), part)

  // Nothing is focused, like right after the window has opened.
  await friend.page.evaluate((text) => {
    const copied = new DataTransfer()
    copied.setData("text/plain", text)
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }))
  }, invitation.replaceAll("\n", "\r\n"))
  const fields = friend.page.locator("#phrase input")
  assert.equal((await fields.evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value))).join(" "), phrase)
  await friend.page.getByRole("button", { name: "Connect" }).click()
  for (const { page } of [me, friend]) await page.getByText("You are connected", { exact: true }).waitFor()
})

test("a mistyped word gets a suggestion, and the words can't be used before all of them are right", options, async (t) => {
  const { page } = await sitDown(t, room, "claude-code")
  const connect = page.getByRole("button", { name: "Connect" })
  const words = PHRASE_WORD_LIST.slice(0, 6)
  const mistyped = `${words[0]!.slice(0, -1)}q`
  for (const [at, word] of [mistyped, ...words.slice(1)].entries()) await page.getByLabel(`Word ${at + 1} of 6`).fill(word)
  await page.getByText(`converseal doesn't use the word "${mistyped}".`).waitFor()
  assert.equal(await connect.isDisabled(), true)
  await page.getByRole("button", { name: `Use "${words[0]}"` }).click()
  assert.equal(await page.getByLabel("Word 1 of 6").inputValue(), words[0])
  assert.equal(await connect.isEnabled(), true)
})

test("one click sets up the agents, and a program that keeps its settings gets a text to copy", options, async (t) => {
  let programs: readonly AgentProgram[] = [{ name: "Codex", state: "not-set-up" }, { name: "OpenCode", state: "not-set-up" }]
  const textToAdd = '"converseal": {"type":"local"}'
  const setUp = (): void => void (programs = [{ name: "Codex", state: "start-again" }, { name: "OpenCode", state: "add-by-hand", textToAdd }])
  const { page } = await sitDown(t, room, "claude-code", { agentPrograms: { list: () => programs, lookAgain: () => undefined, setUp } })
  for (const text of ["read_conversation", "wait_for_message", "send_message", "offer_file", "Sending a file still needs your click"]) await page.locator("#set-up").getByText(text).waitFor()
  await page.getByRole("button", { name: "Set up both agents" }).click()
  await page.getByText("set up. If it is open, start it again").waitFor()
  assert.equal(await page.getByRole("button", { name: "Set up" }).count(), 0)
  await page.getByRole("button", { name: "Copy the text" }).click()
  await page.getByText("Copied. Add it to the MCP servers of OpenCode.").waitFor()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), textToAdd)
})

test("the start page names what would fail, and looks again after a click", options, async (t) => {
  const env = { ...process.env, FAKE_CLAUDE: "logged-out" }
  const claude = { find: () => [process.execPath, FAKE_CLAUDE] as const, folder: process.cwd(), server: { command: "none", args: [] }, env }
  const { page } = await sitDown(t, room, "claude-code", { claude })
  await page.getByText("Nobody is logged in to Claude Code").waitFor()
  await page.getByText('Run "claude auth login" in a terminal, then check again.').waitFor()
  env.FAKE_CLAUDE = ""
  await page.getByRole("button", { name: "Check again" }).click()
  await page.getByText("Checked: the relay answers").waitFor()
})

test("the window says why Claude Code can't read files, and a click sends it away", options, async (t) => {
  const home = mkdtempSync(join(room.folder, "home-of-claude-"))
  const env = { ...process.env, HOME: home, FAKE_CLAUDE: "" }
  const claude = { find: () => [process.execPath, FAKE_CLAUDE] as const, folder: home, server: { command: process.execPath, args: [CLI, "mcp"] }, env }
  const [me] = await meetInWindows(t, room, { claude })
  await me.page.getByRole("heading", { name: "it can't read any files" }).waitFor()
  await me.page.getByText("cd path/to/your/project").waitFor()
  await me.page.getByRole("button", { name: "Stop Claude" }).click()
  await me.page.getByRole("heading", { name: "it can't read any files" }).waitFor({ state: "detached" })
  assert.equal(await me.page.getByRole("button", { name: "Stop Claude" }).count(), 0)
})

test("a set-up that fails says so and stays possible", options, async (t) => {
  const setUp = (): void => {
    throw new Error("Not every agent program could be set up. The terminal says why.")
  }
  const { page } = await sitDown(t, room, "claude-code", { agentPrograms: { list: () => [{ name: "Codex", state: "not-set-up" }], lookAgain: () => undefined, setUp } })
  await page.getByRole("button", { name: "Set up Codex" }).click()
  await page.getByText("Not every agent program could be set up.").waitFor()
  assert.ok(await page.getByRole("button", { name: "Set up Codex" }).isEnabled())
})

test("an agent that joins early waits, and the window shows it", options, async (t) => {
  const me = await sitDown(t, room, "claude-code", { agentPrograms: { list: () => [{ name: "Claude Code", state: "ready" }], lookAgain: () => undefined, setUp: () => undefined } })
  await me.page.getByText("ready to join").waitFor()
  const waiting = me.agent("wait_for_message", {})
  await me.page.locator("#my-side").getByText("waits with you").waitFor()
  await me.program.stop()
  await waiting.catch(() => undefined)
})

test("the window brings its own fonts, loads nothing from elsewhere and fits a narrow screen", options, async (t) => {
  const { page } = await sitDown(t, room, "claude-code", { viewport: NARROW })
  const requests: string[] = []
  page.on("request", (request) => requests.push(request.url()))
  await page.reload()
  await page.getByRole("heading", { name: "Solve it together" }).waitFor()
  // Asks the page's own font files, so an installed font of the same name doesn't count.
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.fonts].map((font) => font.load()))
    return [...new Set([...document.fonts].filter(({ status }) => status === "loaded").map(({ family }) => family.replaceAll('"', "")))].sort()
  })
  assert.deepEqual(loaded, ["IBM Plex Mono", "Lexend", "Space Grotesk"])
  assert.match(await page.evaluate(() => getComputedStyle(document.body).fontFamily), /Lexend/)
  assert.deepEqual(requests.filter((url) => new URL(url).origin !== new URL(page.url()).origin), [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
})
