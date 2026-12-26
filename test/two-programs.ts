import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { after } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import type { Agent } from "../src/conversation/items.js"
import { LINK_TIMING, type LinkTiming } from "../src/link/steady-link.js"
import { Program, type ProgramEvent } from "../src/program/program.js"

/**
 * Pings, new attempts and giving up come quickly here, so that no test waits long for them.
 *
 * `brokenAfterMs` stays the real one: a busy computer that stands still for a moment must not look
 * like a dead connection. Only a test about silence shortens it.
 */
export const TEST_TIMING: LinkTiming = { ...LINK_TIMING, pingAfterMs: 60, giveUpAfterMs: 4_000, retryAfterMs: 20 }

export const claude: Agent = { id: "a1", name: "Claude Code" }

const NEVER_AFTER_MS = 15_000

/** Wait for something that is about to happen, and say what it was when it does not. */
export async function until(condition: () => boolean): Promise<void> {
  const giveUpAt = Date.now() + NEVER_AFTER_MS
  while (!condition()) {
    if (Date.now() > giveUpAt) throw new Error(`this never became true: ${condition.toString()}`)
    await sleep(2)
  }
}

/** A folder for the files of one test file. It is gone after its tests. */
export function makeTestFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "converseal-test-"))
  after(() => rmSync(folder, { recursive: true, force: true }))
  return folder
}

export interface TestProgram {
  readonly program: Program
  readonly filesFolder: string
  /** Every line of the log, as text. */
  readonly logged: string[]
  readonly events: ProgramEvent[]
  until(condition: () => boolean): Promise<void>
}

export function makeProgram(relay: URL, folder: string): TestProgram {
  const filesFolder = join(mkdtempSync(join(folder, "state-")), "files")
  const logged: string[] = []
  const write = (message: string, fields?: object): void => void logged.push(`${message} ${JSON.stringify(fields)}`)
  const program = new Program({ relay, filesFolder, log: { info: write, warn: write }, timing: TEST_TIMING })
  const events: ProgramEvent[] = []
  program.subscribe((event) => events.push(event))
  return { program, filesFolder, logged, events, until }
}

/** Two programs that have met through a phrase, typed in capitals and with dashes. */
export async function meetByPhrase(relay: URL, folder: string): Promise<{ host: TestProgram; guest: TestProgram; phrase: string }> {
  const [host, guest] = [makeProgram(relay, folder), makeProgram(relay, folder)]
  const started = host.program.startConversation()
  await until(() => host.program.state.phase.name === "waiting")
  const { phase } = host.program.state
  const phrase = phase.name === "waiting" ? phase.phrase : ""
  await guest.program.joinConversation(phrase.toUpperCase().replaceAll(" ", " - "))
  await started
  return { host, guest, phrase }
}
