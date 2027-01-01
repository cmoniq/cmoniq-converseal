import assert from "node:assert/strict"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { meetInWindows, openRoom, options, sitDown } from "./people-at-windows.js"

const room = openRoom()

test("the address opens one window and shows nothing to whoever uses it again", options, async (t) => {
  const { page, program } = await sitDown(t, room, "claude-code")
  assert.equal(new URL(page.url()).hash, "", "the code does not stay in the address")
  await page.reload()
  await page.getByRole("heading", { name: "Solve it together" }).waitFor()
  const other = await page.context().newPage()
  await other.goto(program.address)
  await other.getByRole("heading", { name: "This address was already used" }).waitFor()
})

test("what a friend writes is shown as text and code, and never runs or becomes a link", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  await friend.page.getByRole("textbox", { name: "Message" }).fill("<img src=x onerror=\"document.title='taken over'\"> see https://a.example\n```js\nconst a = `1`\n```\nand `this`")
  await friend.page.keyboard.press("Enter")
  const item = me.page.locator("#people-items li")
  await item.waitFor()
  assert.deepEqual(await item.locator("p, pre").allTextContents(), [
    "<img src=x onerror=\"document.title='taken over'\"> see https://a.example",
    "const a = `1`",
    "and this",
  ])
  assert.equal(await item.locator("img, a").count(), 0)
  assert.equal(await me.page.title(), "converseal")
})

test("a screenshot that somebody pastes is a picture in both windows", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  const [width, height] = [40, 30]
  const text = me.page.getByRole("textbox", { name: "Message" })
  await text.evaluate(async (box, [width, height]) => {
    const canvas = new OffscreenCanvas(width!, height!)
    canvas.getContext("2d")!.fillRect(0, 0, width!, height!)
    const copied = new DataTransfer()
    copied.items.add(new File([await canvas.convertToBlob()], "image.png", { type: "image/png" }))
    // The clipboard of whoever runs this test stays as it is.
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }))
  }, [width, height])
  await me.page.getByRole("button", { name: "Remove image.png" }).waitFor()
  await text.press("Enter")
  for (const { page } of [me, friend]) {
    const picture = page.locator("#people-items img[src]")
    assert.equal(await picture.getAttribute("alt"), "Preview of image.png")
    const size = await picture.evaluate(async (image: HTMLImageElement) => {
      await image.decode()
      return [image.naturalWidth, image.naturalHeight]
    })
    assert.deepEqual(size, [width, height])
  }
})

test("a file of an agent waits for the click, with its name, its source, its size and its beginning (WF-CVS-02)", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  const path = join(room.folder, "build.log")
  writeFileSync(path, "ERROR config.json was not found\n")
  await me.agent("offer_file", { path, reason: "The first error is at the top." })
  const card = me.page.getByRole("region", { name: "Claude Code wants to send build.log" })
  await card.getByText("ERROR config.json was not found").waitFor()
  for (const text of [`From ${path}`, "32 bytes", "“The first error is at the top.”"]) assert.ok(await card.getByText(text).isVisible(), text)
  assert.equal(await me.page.title(), "(1) Your click is needed")
  assert.equal(await friend.page.locator("#agents-items .lc-log-entry").count(), 0)
  await card.getByRole("button", { name: "Send it" }).click()
  await friend.page.locator("#agents-items .lc-log-entry").getByText("ERROR config.json was not found").waitFor()
  const saving = friend.page.waitForEvent("download")
  await friend.page.getByRole("button", { name: "Save" }).click()
  assert.equal((await saving).suggestedFilename(), "build.log")
})

test("after 20 agent messages in a row the window asks, and one click lets the agents go on (WF-CVS-02)", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  for (let count = 0; count < 20; count += 1) await (count % 2 === 0 ? me : friend).agent("send_message", { text: `message ${count + 1}` })
  for (const { page } of [me, friend]) await page.getByText("They have written 20 messages in a row.").waitFor()
  await friend.page.getByRole("button", { name: "Let them go on" }).click()
  await me.page.getByText("Your friend let the agents go on").waitFor()
  assert.equal(await me.page.getByText("The agents are waiting for one of you").count(), 0)
  await me.agent("send_message", { text: "one more" })
})

test("a text over 8,000 characters can't be sent, and the page says by how much", options, async (t) => {
  const [me] = await meetInWindows(t, room)
  const [text, send] = [me.page.getByRole("textbox", { name: "Message" }), me.page.getByRole("button", { name: "Send", exact: true })]
  assert.equal(await send.isDisabled(), true, "there is nothing to send yet")
  await text.fill("x".repeat(8_001))
  assert.ok(await me.page.getByText("1 character too many. Send a longer text as a file.").isVisible())
  assert.equal(await send.isDisabled(), true)
  await text.fill("x".repeat(8_000))
  await send.click()
  await me.page.locator("#people-items li").waitFor()
  assert.equal(await text.inputValue(), "")
})

test("the end empties both windows, and a stopped program is noticed at once", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  await me.page.getByRole("textbox", { name: "Message" }).fill("a secret")
  await me.page.keyboard.press("Enter")
  await friend.page.getByText("a secret").waitFor()
  await me.page.locator("#end").click()
  await me.page.locator("#end-now").click()
  await friend.page.getByText("Your friend ended the conversation.").waitFor()
  for (const { page } of [me, friend]) {
    await page.getByRole("heading", { name: "The conversation is over" }).waitFor()
    assert.equal((await page.content()).includes("a secret"), false, "nothing of it stays in the page")
  }
  await friend.program.stop()
  await friend.page.getByRole("heading", { name: "converseal has stopped" }).waitFor({ timeout: 1_000 })
})

test("people and agents have an area each side by side, and one list with panels in a narrow window", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  const write = async (text: string): Promise<void> => {
    await me.page.getByRole("textbox", { name: "Message" }).fill(text)
    await me.page.keyboard.press("Enter")
    await me.page.locator("#people-items").getByText(text).waitFor()
  }
  await write("the build fails")
  await me.agent("send_message", { text: "config.json is missing" })
  await friend.agent("send_message", { text: "prepare writes it" })
  await me.page.locator("#agents-items").getByText("prepare writes it").waitFor()
  await write("found it")
  const [people, agents] = [me.page.locator("#people-items"), me.page.locator("#agents-items")]
  assert.equal(await people.getByText("config.json is missing").count(), 0)
  assert.ok(await people.getByRole("button", { name: "2 messages from the agents" }).isVisible())
  assert.equal(await agents.getByText("found it").count(), 0)
  const boxes = await Promise.all(["people", "agents"].map((of) => me.page.locator(`.lc-room[data-of=${of}]`).boundingBox()))
  assert.ok(boxes[0]!.x + boxes[0]!.width <= boxes[1]!.x + 1, "side by side")
  const shapeOf = (kind: string) => me.page.locator(`.lc-who .lc-portrait[data-kind=${kind}] .is-shape`).first().evaluate((node) => node.tagName)
  assert.notEqual(await shapeOf("person"), await shapeOf("agent"), "an own shape, not only an own colour")

  await me.page.setViewportSize({ width: 899, height: 800 })
  await me.page.locator("body[data-layout=one]").waitFor()
  assert.equal(await agents.isVisible(), false)
  assert.deepEqual(await people.locator(":scope > li").evaluateAll((nodes) => nodes.map((node) => node.querySelectorAll(".lc-log-entry").length)), [0, 2, 0], "a balloon, the panel of both agents, a balloon")
  await me.page.setViewportSize({ width: 900, height: 800 })
  await me.page.locator("body[data-layout=two]").waitFor()
})

test("both windows show whose agent is missing, what an agent does and how much is left", options, async (t) => {
  const [me, friend] = await meetInWindows(t, room)
  for (const { page } of [me, friend]) assert.equal(await page.locator("#table").getByText("not here yet").count(), 2)
  await me.agent("send_message", { text: "hello" })
  const seatOf = (person: typeof me, side: string) => person.page.locator(`#seats-${side}`).getByRole("listitem").filter({ hasText: "Claude Code" })
  await seatOf(me, "mine").getByText("working").waitFor()
  await seatOf(friend, "friend").getByText("working").waitFor()
  await friend.page.locator("#seats-mine").getByText("not here yet").waitFor()
  for (const { page } of [me, friend]) await page.getByText("19 more until a break").waitFor()
})
