import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import type { Page } from "playwright-core"
import { enterPhrase, meetInWindows, openRoom, options, sitDown } from "./people-at-windows.js"

const room = openRoom()

const FOUND = [
  "## What I *found*", "", "The build reads `config.json` too **early**.", "",
  "1. First", "   - inner", "2. Second", "", "> quoted", "",
  "| Step | Result |", "|---|---|", "| build | fails |", "",
  "See [the guide](https://example.org/a) and <b>no markup</b>, src/**/*.ts too.",
].join("\n")
const LONG = Array.from({ length: 30 }, (_, at) => `Paragraph ${at + 1}`).join("\n\n")

/** What the window told the person outside of the page. */
async function recordNotifications(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const told: string[] = []
    class Recorder extends EventTarget {
      static readonly permission = "granted"
      constructor(title: string, options?: NotificationOptions) {
        super()
        told.push(options?.body === undefined ? title : `${title}: ${options.body}`)
      }
    }
    Object.assign(window, { Notification: Recorder, told })
    document.hasFocus = () => false
  })
  return () => page.evaluate(() => (window as unknown as { told: string[] }).told)
}

test("a message shows its format, never its markup, and where a link leads", options, async (t) => {
  const [me] = await meetInWindows(t, room)
  await me.agent("send_message", { text: FOUND })
  const said = me.page.locator(".lc-log-entry .lc-formatted")
  await said.getByRole("heading", { name: "What I found" }).waitFor()
  for (const [selector, text] of [["p > code", "config.json"], ["strong", "early"], ["ol > li ul > li", "inner"], ["blockquote", "quoted"], ["th >> nth=1", "Result"], ["td >> nth=1", "fails"], [".lc-formatted-heading em", "found"]] as const) {
    assert.equal(await said.locator(selector).textContent(), text, selector)
  }
  assert.equal(await said.locator("> p").last().textContent(), "See the guide (https://example.org/a) and <b>no markup</b>, src/**/*.ts too.")
  assert.equal(await said.locator("a, b").count(), 0)
})

test("a long message shows its beginning, and a click shows all of it", options, async (t) => {
  const [me] = await meetInWindows(t, room)
  await me.agent("send_message", { text: "Short" })
  await me.agent("send_message", { text: LONG })
  const showAll = me.page.getByRole("button", { name: "Show all" })
  await showAll.waitFor()
  assert.equal(await showAll.count(), 1, "the short message has no button")
  const part = me.page.locator(".lc-foldable-part").last()
  const height = (): Promise<number> => part.evaluate((node) => node.getBoundingClientRect().height)
  assert.ok((await height()) <= 300)
  await showAll.click()
  assert.ok((await height()) > 400)
  await me.page.getByRole("button", { name: "Show less" }).click()
  assert.ok((await height()) <= 300)
})

test("the end needs a second click, and afterwards both can save the messages until they go on (WF-CVS-04)", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  await me.agent("send_message", { text: "It is **config.json**." })
  await friend.page.locator("input[type=file]").setInputFiles({ name: "build.log", mimeType: "text/plain", buffer: Buffer.from("secret content") })
  await friend.page.getByRole("button", { name: "Send", exact: true }).click()
  await me.page.getByText("build.log").first().waitFor()

  const question = me.page.getByRole("dialog", { name: "End the conversation?" })
  await me.page.locator("#end").click()
  await question.getByText("All files are deleted on both computers").waitFor()
  await me.page.keyboard.press("Enter")
  await question.waitFor({ state: "hidden" })
  await me.agent("send_message", { text: "Still here" })
  await friend.page.getByText("Still here").waitFor()

  await me.page.locator("#end").click()
  await question.getByRole("button", { name: "End conversation" }).click()
  for (const { page } of [me, friend]) {
    const save = page.getByRole("button", { name: "Save the conversation" })
    const [download] = await Promise.all([page.waitForEvent("download"), save.click()])
    assert.match(download.suggestedFilename(), /^converseal-\d{4}-\d\d-\d\d-\d{4}\.md$/)
    const saved = readFileSync(await download.path(), "utf8")
    assert.match(saved, /^## \d\d:\d\d Claude Code \(.+\)\n\nIt is \*\*config\.json\*\*\.$/m)
    assert.match(saved, /File: build\.log, 14 bytes/)
    assert.ok(!saved.includes("secret content"))
    assert.equal(await page.getByText("Still here").count(), 0, "the window doesn't show the messages any more")
    await page.getByRole("button", { name: "Start another conversation" }).click()
    await save.waitFor({ state: "hidden" })
  }
})

test("a conversation without a message offers nothing to save", options, async (t) => {
  const [me] = await meetInWindows(t, room)
  await me.page.locator("#end").click()
  await me.page.locator("#end-now").click()
  await me.page.getByRole("heading", { name: "The conversation is over" }).waitFor()
  assert.equal(await me.page.getByRole("button", { name: "Save the conversation" }).count(), 0)
})

test("a window in the background tells who needs the person, and never what was written", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  const toldMe = await recordNotifications(me.page)
  const write = async (text: string): Promise<void> => {
    await friend.page.getByRole("textbox", { name: "Message" }).fill(text)
    await friend.page.keyboard.press("Enter")
    await me.page.getByText(text).waitFor()
  }
  await friend.agent("send_message", { text: "Agents among themselves" })
  await me.page.getByText("Agents among themselves").waitFor()
  assert.deepEqual(await toldMe(), [])
  await write("A secret")
  assert.deepEqual(await toldMe(), ["Your friend wrote"])
  await me.page.evaluate(() => void (document.hasFocus = () => true))
  await write("Seen at once")
  assert.deepEqual(await toldMe(), ["Your friend wrote"])
  await me.page.evaluate(() => void (document.hasFocus = () => false))
  await friend.page.locator("#end").click()
  await friend.page.locator("#end-now").click()
  await me.page.getByRole("heading", { name: "The conversation is over" }).waitFor()
  assert.deepEqual(await toldMe(), ["Your friend wrote", "The conversation is over"])
})

test("a waiting friend, a file and a break of the agents are worth a notification", options, async (t) => {
  const [me, friend] = await Promise.all([sitDown(t, room, "claude-code"), sitDown(t, room, "codex")])
  const toldMe = await recordNotifications(me.page)
  await me.page.getByRole("button", { name: "Invite a friend" }).click()
  await enterPhrase(friend.page, (await me.page.locator("#phrase-shown:not(:empty)").textContent())!)
  await friend.page.getByRole("button", { name: "Connect" }).click()
  await me.page.getByText("You are connected", { exact: true }).waitFor()
  await friend.page.locator("input[type=file]").setInputFiles({ name: "build.log", mimeType: "text/plain", buffer: Buffer.from("log") })
  await friend.page.getByRole("button", { name: "Send", exact: true }).click()
  await me.page.getByText("build.log").first().waitFor()
  // The tool may answer only after the click of the person, which never comes here.
  void me.agent("offer_file", { path: import.meta.filename, reason: "Look" }).catch(() => undefined)
  await me.page.getByRole("button", { name: "Send it" }).waitFor()
  for (let at = 0; at < 20; at += 1) await friend.agent("send_message", { text: `Step ${at}` })
  await me.page.waitForFunction(() => (window as unknown as { told: string[] }).told.length > 3)
  assert.deepEqual(await toldMe(), ["Your friend is here", "Your friend sent a file", "An agent wants to send a file", "The agents are waiting for you"])
})
