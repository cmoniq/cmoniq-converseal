import { existsSync, mkdtempSync } from "node:fs"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { findPlaces, type ProgramPlaces } from "../src/program-places.js"
import { runProgram, type RunOptions } from "../src/run-program.js"
import { TEST_TIMING, until } from "./two-programs.js"

/** The places of a person whose home is a new, empty folder. */
export function makePlaces(folder: string): ProgramPlaces {
  const home = mkdtempSync(join(folder, "home-"))
  return findPlaces({ HOME: home, XDG_STATE_HOME: join(home, "state"), XDG_CONFIG_HOME: join(home, "config") })
}

export interface RunningProgram {
  readonly places: ProgramPlaces
  /** What the terminal shows. */
  readonly lines: string[]
  /** The address of the first window. */
  readonly address: string
  readonly ended: Promise<void>
  stop(): Promise<void>
}

/** Run converseal like the command does, until the test is over. */
export async function runConverseal(t: TestContext, relay: URL, places: ProgramPlaces, special: Partial<RunOptions> = {}): Promise<RunningProgram> {
  const [lines, addresses, stopping]: [string[], string[], AbortController] = [[], [], new AbortController()]
  let hasEnded = false
  const ended = runProgram({
    relay,
    places,
    version: "1.2.3",
    agentPrograms: { list: () => [], lookAgain: () => undefined, setUp: () => undefined },
    claude: { find: () => undefined, folder: places.filesFolder, server: { command: "none", args: [] }, env: { HOME: places.filesFolder } },
    startCommand: { command: "converseal", needsPackageFile: true },
    log: { info: () => undefined, warn: () => undefined },
    print: (line) => lines.push(line),
    openWindow: (address) => addresses.push(address),
    stop: stopping.signal,
    timing: TEST_TIMING,
    ...special,
  }).finally(() => (hasEnded = true))
  const stop = (): Promise<void> => {
    stopping.abort()
    return ended
  }
  // A refused start is reported below.
  ended.catch(() => undefined)
  t.after(() => stop().catch(() => undefined))
  await until(() => hasEnded || (addresses.length > 0 && existsSync(places.doorFile)))
  if (hasEnded) await ended
  return { places, lines, address: addresses[0]!, ended, stop }
}
