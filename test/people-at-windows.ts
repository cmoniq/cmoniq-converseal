import assert from "node:assert/strict"
import { accessSync, constants, mkdirSync } from "node:fs"
import { delimiter, isAbsolute, join } from "node:path"
import { after, before, type TestContext } from "node:test"
import { chromium, type Browser, type Page } from "playwright-core"
import { AgentTools } from "../src/agents/agent-tools.js"
import { readDoorFile } from "../src/agents/door-client.js"
import { listBrowserCommands } from "../src/open-browser.js"
import type { RunOptions } from "../src/run-program.js"
import { makePlaces, runConverseal, type RunningProgram } from "./running-program.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { makeTestFolder } from "./two-programs.js"

/** The first installed browser in which converseal opens a window of its own. All of them run the page the same way. */
function findBrowser(): string | undefined {
  const folders = (process.env.PATH ?? "").split(delimiter)
  const programs = listBrowserCommands("", process.platform, process.env).flatMap(([program, option]) => (option?.startsWith("--app=") ? program : []))
  const paths = programs.flatMap((program) => (isAbsolute(program) ? program : folders.map((folder) => join(folder, program))))
  return paths.find((path) => {
    try {
      accessSync(path, constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

export const executablePath = findBrowser()
/** Skips the tests of the window where no browser can show it. */
export const options = { skip: executablePath === undefined ? "there is no Chrome, Chromium or Edge on this computer" : false }

export const WIDE = { width: 1280, height: 800 }
export const NARROW = { width: 420, height: 800 }

type Special = Partial<RunOptions> & {
  readonly viewport?: { readonly width: number; readonly height: number }
  readonly hasTouch?: boolean
  readonly isMobile?: boolean
}

/** What the tests of one file share. */
export interface Room {
  readonly folder: string
  relay: StandInRelay
  browser?: Browser
}

/** A browser and a relay for all tests of a file. */
export function openRoom(): Room {
  const room = { folder: makeTestFolder() } as Room
  before(async () => {
    room.relay = await startStandInRelay()
    if (executablePath) {
      const xdgConfigHome = join(room.folder, "xdg-config")
      const xdgCacheHome = join(room.folder, "xdg-cache")
      mkdirSync(xdgConfigHome, { recursive: true })
      mkdirSync(xdgCacheHome, { recursive: true })
      room.browser = await chromium.launch({
        executablePath,
        args: ["--no-sandbox", "--disable-crash-reporter"],
        env: { ...process.env, HOME: room.folder, XDG_CONFIG_HOME: xdgConfigHome, XDG_CACHE_HOME: xdgCacheHome },
      })
    }
  })
  after(async () => {
    await room.browser?.close()
    await room.relay.close()
  })
  return room
}

/** Somebody at a window of converseal, with an agent. */
export interface Person {
  readonly page: Page
  readonly program: RunningProgram
  /** Let the agent of this person use a tool. */
  agent(tool: string, input: object): Promise<string>
}

/** Start converseal for somebody, and open its window. */
export async function sitDown(t: TestContext, { browser, relay, folder }: Room, agentName: string, { viewport = WIDE, hasTouch, isMobile, ...special }: Special = {}): Promise<Person> {
  const program = await runConverseal(t, relay.address, makePlaces(folder), special)
  const context = await browser!.newContext({
    viewport,
    ...(hasTouch !== undefined ? { hasTouch } : {}),
    ...(isMobile !== undefined ? { isMobile } : {}),
    permissions: ["clipboard-read", "clipboard-write"],
  })
  t.after(() => context.close())
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on("pageerror", (error) => assert.fail(`the page failed: ${error.message}`))
  await page.goto(program.address)
  await page.getByRole("heading", { name: "Solve it together" }).waitFor()
  const tools = new AgentTools(() => readDoorFile(program.places.doorFile))
  tools.nameAgent(agentName)
  const agent = async (tool: string, input: object): Promise<string> => {
    const { text, isError } = await tools.call(tool, input as Record<string, unknown>, new AbortController().signal)
    assert.equal(isError, false, text)
    return text
  }
  return { page, program, agent }
}

/** Two people who connect in their windows, through the six words. */
export async function meetInWindows(t: TestContext, room: Room, special: Special = {}): Promise<[Person, Person]> {
  const [me, friend] = await Promise.all([sitDown(t, room, "claude-code", special), sitDown(t, room, "codex", special)])
  await me.page.getByRole("button", { name: "Invite a friend" }).click()
  const phrase = await me.page.locator("#phrase-shown:not(:empty)").textContent()
  await enterPhrase(friend.page, phrase!)
  await friend.page.getByRole("button", { name: "Connect" }).click()
  for (const { page } of [me, friend]) await page.getByText("You are connected", { exact: true }).waitFor()
  return [me, friend]
}

/** Type the words one after the other. A complete word leads on to the next field. */
export async function enterPhrase(page: Page, phrase: string): Promise<void> {
  await page.getByLabel("Word 1 of 6").click()
  await page.keyboard.type(phrase.trim().replaceAll(" ", ""))
}
