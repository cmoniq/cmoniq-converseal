import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { PHRASE_WORD_LIST } from "../src/phrase-words.js"
import type { AgentProgram } from "../src/window/window-protocol.js"
import { meetInWindows, NARROW, openRoom, options, sitDown } from "./people-at-windows.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const FAKE_CLAUDE = fileURLToPath(new URL("../../test/fake-claude.mjs", import.meta.url))

const room = openRoom()

test("the invitation tells the friend everything, and pasted anywhere it fills in the six words (WF-CVS-01)", options, async (t) => {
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

test("first-run invitation and connected UI clarify Windows PowerShell shims and agent-vs-window boundary", options, async (t) => {
  const readyAgents = { list: () => [{ name: "Claude Code", state: "ready" as const }], lookAgain: () => undefined, setUp: () => undefined }
  const [me, friend] = await Promise.all([
    sitDown(t, room, "claude-code", { agentPrograms: readyAgents }),
    sitDown(t, room, "codex", { agentPrograms: readyAgents }),
  ])
  await me.page.getByRole("button", { name: "Invite a friend" }).click()
  await me.page.locator("#phrase-shown:not(:empty)").waitFor()
  await me.page.getByText("What the invitation says").click()
  const invitation = (await me.page.locator("#invitation").textContent()) ?? ""
  for (const part of ["Command Prompt", "converseal.cmd", ".ps1", "Restricted"]) assert.ok(invitation.includes(part), part)
  assert.match((await me.page.locator("#hand-over-lead").textContent()) ?? "", /IDE\/CLI chat.*not this window/i)
  await me.page.locator("#hand-over").getByRole("button", { name: "Copy prompt for your agent" }).click()
  await me.page.getByText("Copied. Paste it into your agent's own IDE/CLI chat — not into this converseal window.").waitFor()

  const phrase = (await me.page.locator("#phrase-shown").textContent())!.trim()
  await friend.page.evaluate((text) => {
    const copied = new DataTransfer()
    copied.setData("text/plain", text)
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }))
  }, phrase)
  await friend.page.getByRole("button", { name: "Connect" }).click()
  await me.page.getByText("You are connected", { exact: true }).waitFor()

  assert.match((await me.page.locator("#people-welcome").textContent()) ?? "", /agent's own IDE or terminal chat, not in this box/i)
  assert.match((await me.page.locator("#text").getAttribute("placeholder")) ?? "", /prompt your agent in its own IDE\/CLI/i)
  const agentsWelcome = (await me.page.locator("#agents-welcome").textContent()) ?? ""
  assert.match(agentsWelcome, /own IDE or terminal chat — not in this converseal window/i)
  assert.match(agentsWelcome, /shared chat and file-approval pane/i)
  await me.page.locator("#agents-welcome").getByRole("button", { name: "Copy prompt for your agent" }).waitFor()
})

test("375x812 start orders Invite/Connect above Your side on a single-row top bar and open chat keeps >=2 bubbles visible above #asks-inline", options, async (t) => {
  const mobile = { width: 375, height: 812 }
  const home = mkdtempSync(join(room.folder, "home-mobile-"))
  const env = { ...process.env, HOME: home, FAKE_CLAUDE: "" }
  const claude = { find: () => [process.execPath, FAKE_CLAUDE] as const, folder: home, server: { command: process.execPath, args: [CLI, "mcp"] }, env }
  const [me, friend] = await Promise.all([
    sitDown(t, room, "claude-code", { viewport: mobile, hasTouch: true, isMobile: true, claude }),
    sitDown(t, room, "codex", { viewport: mobile, hasTouch: true, isMobile: true }),
  ])

  // Start screen at 375x812: single-row top bar when only theme + i are visible, CTA above fold & above Your side.
  const startMetrics = await me.page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>(".bar")!.getBoundingClientRect()
    const mark = document.querySelector<HTMLElement>(".lc-wordmark")!.getBoundingClientRect()
    const theme = document.getElementById("theme")!.getBoundingClientRect()
    const info = document.getElementById("about-trigger")!.getBoundingClientRect()
    const invite = document.querySelector<HTMLElement>("#start-form button")!.getBoundingClientRect()
    const friendSide = document.querySelector<HTMLElement>('[data-side="friend"]')!.getBoundingClientRect()
    const mySide = document.querySelector<HTMLElement>('[data-side="mine"]')!.getBoundingClientRect()
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      barHeight: bar.height,
      singleRow: Math.abs(mark.top + mark.height / 2 - (theme.top + theme.height / 2)) < 16 && Math.abs(theme.top - info.top) < 8,
      inviteBottom: invite.bottom,
      friendAboveMine: friendSide.top < mySide.top,
      themeSize: [theme.width, theme.height],
      infoSize: [info.width, info.height],
      inviteSize: [invite.width, invite.height],
    }
  })
  assert.equal(startMetrics.overflow, 0, "start screen has 0px horizontal overflow")
  assert.equal(startMetrics.singleRow, true, "top bar stays single-row when only theme + i are visible")
  assert.ok(startMetrics.barHeight <= 72, `expected compact single-row bar, got ${startMetrics.barHeight}px`)
  assert.equal(startMetrics.friendAboveMine, true, "Your friend's side renders above Your side on narrow screens")
  assert.ok(startMetrics.inviteBottom <= 812, `Invite CTA must sit above the 812px fold (bottom=${startMetrics.inviteBottom})`)
  assert.ok(startMetrics.themeSize[0] >= 44 && startMetrics.themeSize[1] >= 44, "theme toggle >= 44x44px")
  assert.ok(startMetrics.infoSize[0] >= 44 && startMetrics.infoSize[1] >= 44, "info button >= 44x44px")
  assert.ok(startMetrics.inviteSize[1] >= 44, "Invite CTA >= 44px tall")

  // Connect and open chat with companion note + pending file offer + messages.
  await me.page.getByRole("button", { name: "Invite a friend" }).click()
  const phrase = (await me.page.locator("#phrase-shown:not(:empty)").textContent())!.trim()
  await friend.page.evaluate((text) => {
    const copied = new DataTransfer()
    copied.setData("text/plain", text)
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }))
  }, phrase)
  await friend.page.getByRole("button", { name: "Connect" }).click()
  await me.page.getByText("You are connected", { exact: true }).waitFor()

  for (const [who, text] of [[me, "First human message"], [friend, "Second message from friend"], [me, "Third message to verify scroll"]] as const) {
    await who.page.getByRole("textbox", { name: "Message" }).fill(text)
    await who.page.keyboard.press("Enter")
    await me.page.locator("#people-items").getByText(text).waitFor()
  }

  const offerPath = join(room.folder, "mobile-build.log")
  writeFileSync(offerPath, "ERROR line 1\nERROR line 2\n")
  await me.agent("offer_file", { path: offerPath, reason: "Checking mobile layout" })
  await me.page.locator("#companion-note .lc-ask.is-compact").waitFor()
  await me.page.locator("#asks .lc-ask").waitFor()

  const openMetrics = await me.page.evaluate(() => {
    const scrollRect = document.getElementById("people-scroll")!.getBoundingClientRect()
    const asksRect = document.getElementById("asks-inline")!.getBoundingClientRect()
    const noteCard = document.querySelector<HTMLElement>("#companion-note .lc-ask")!
    const noteRect = noteCard.getBoundingClientRect()
    const noteBody = noteCard.querySelector<HTMLElement>(".lc-ask-body")!
    const visibleBubbles = [...document.querySelectorAll<HTMLElement>("#people-items .lc-said")].filter((el) => {
      const r = el.getBoundingClientRect()
      return r.bottom > scrollRect.top + 8 && r.top < scrollRect.bottom - 8
    }).length
    const controls = [
      document.getElementById("end"),
      document.getElementById("stop-claude"),
      document.getElementById("theme"),
      document.getElementById("about-trigger"),
      document.getElementById("attach"),
      document.getElementById("send"),
      noteCard.querySelector<HTMLElement>(".lc-text-button"),
      noteCard.querySelector<HTMLElement>(".lc-icon-button"),
    ].filter((el): el is HTMLElement => el !== null && !el.hidden)
    const undersized = controls
      .map((el) => ({ label: el.id || el.getAttribute("aria-label") || el.textContent?.trim(), w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) }))
      .filter((c) => c.w < 44 || c.h < 44)
    const wide = [...document.querySelectorAll<HTMLElement>("*")]
      .map((el) => ({ tag: el.tagName, id: el.id, cls: typeof el.className === "string" ? el.className : "", right: Math.round(el.getBoundingClientRect().right), width: Math.round(el.getBoundingClientRect().width) }))
      .filter((x) => x.right > window.innerWidth + 1)
      .slice(0, 10)
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      wide,
      scrollHeight: Math.round(scrollRect.height),
      asksHeight: Math.round(asksRect.height),
      noteTopClipped: noteRect.top < asksRect.top - 1,
      noteCollapsed: noteBody.hidden,
      visibleBubbles,
      undersized,
    }
  })
  assert.equal(openMetrics.overflow, 0, `open chat has 0px horizontal overflow (wide=${JSON.stringify(openMetrics.wide)})`)
  assert.equal(openMetrics.noteCollapsed, true, "non-blocking companion note collapses by default on narrow layout")
  assert.equal(openMetrics.noteTopClipped, false, "top of companion note is never clipped")
  assert.ok(openMetrics.visibleBubbles >= 2, `expected >= 2 visible message bubbles above #asks-inline, got ${openMetrics.visibleBubbles} (scrollH=${openMetrics.scrollHeight}, asksH=${openMetrics.asksHeight})`)
  assert.deepEqual(openMetrics.undersized, [], "all narrow controls meet >= 44x44px touch targets")
})

test("520x840 IDE side-pane with fine pointer keeps compact desktop control heights and 0px overflow", options, async (t) => {
  const idePane = { width: 520, height: 840 }
  const { page } = await sitDown(t, room, "claude-code", { viewport: idePane, hasTouch: false, isMobile: false })

  const metrics = await page.evaluate(() => {
    const theme = document.getElementById("theme")!.getBoundingClientRect()
    const info = document.getElementById("about-trigger")!.getBoundingClientRect()
    const connect = document.getElementById("connect")!.getBoundingClientRect()
    const bar = document.querySelector<HTMLElement>(".bar")!.getBoundingClientRect()
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      finePointer: window.matchMedia("(pointer: fine)").matches,
      coarsePointer: window.matchMedia("(pointer: coarse)").matches,
      barHeight: Math.round(bar.height),
      themeHeight: Math.round(theme.height),
      infoHeight: Math.round(info.height),
      connectHeight: Math.round(connect.height),
    }
  })
  assert.equal(metrics.overflow, 0, "520x840 IDE side-pane has 0px horizontal overflow")
  assert.equal(metrics.finePointer, true, "520x840 IDE side-pane matches (pointer: fine)")
  assert.equal(metrics.coarsePointer, false, "520x840 IDE side-pane does not match (pointer: coarse)")
  assert.ok(metrics.themeHeight < 44, `theme toggle stays compact (< 44px) on fine pointer, got ${metrics.themeHeight}px`)
  assert.ok(metrics.infoHeight < 44, `info trigger stays compact (< 44px) on fine pointer, got ${metrics.infoHeight}px`)
  assert.ok(metrics.connectHeight < 44, `standard .lc-button stays compact (< 44px) on fine pointer, got ${metrics.connectHeight}px`)
  assert.ok(metrics.barHeight <= 60, `top bar stays compact (<= 60px) at 520px fine pointer, got ${metrics.barHeight}px`)
})
