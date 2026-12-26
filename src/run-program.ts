import { fileURLToPath } from "node:url"
import type { Logger } from "@cmoniq/cmoniq-logging"
import type { AgentPrograms } from "./agent-programs.js"
import { openAgentDoor } from "./agents/agent-door.js"
import { isDoorOpen, readDoorFile, removeDoorFile, writeDoorFile } from "./agents/door-client.js"
import { ClaudeCompanion, type CompanionOptions } from "./companion/claude-companion.js"
import { deleteLeftoverFiles } from "./conversation/session-files.js"
import type { LinkTiming } from "./link/steady-link.js"
import { createKey } from "./local-server.js"
import type { ProgramPlaces } from "./program-places.js"
import { Program, type ProgramState } from "./program/program.js"
import { Refusal } from "./refusal.js"
import { StartChecks } from "./start-checks.js"
import type { StartCommand } from "./window/window-protocol.js"
import { WindowServer } from "./window/window-server.js"

/** The compiled page lies next to the compiled program. */
const PAGE_FOLDER = fileURLToPath(new URL("../page", import.meta.url))

export interface RunOptions {
  readonly relay: URL
  readonly places: ProgramPlaces
  readonly version: string
  readonly agentPrograms: Pick<AgentPrograms, "list" | "lookAgain" | "setUp">
  /** The Claude Code that joins by itself. */
  readonly claude: Pick<CompanionOptions, "find" | "folder" | "server" | "env">
  /** What a friend runs, for the invitation. */
  readonly startCommand: StartCommand
  readonly log: Pick<Logger, "info" | "warn">
  /** Write a line to the terminal of the person. */
  readonly print: (line: string) => void
  /** The port of the window, if it is free. */
  readonly windowPort?: number
  /** Show a window. The address works once. */
  readonly openWindow: (address: string) => void
  /** Called with a function that opens another window, for the key Enter. */
  readonly onReady?: (openAnother: () => void) => void
  /** Aborted when the person stops the program in the terminal. */
  readonly stop: AbortSignal
  readonly timing?: LinkTiming
}

/** Say in the terminal what the person should not miss while the window is out of sight. */
function reportChanges(program: Program, print: (line: string) => void): void {
  let before: ProgramState = program.state
  program.subscribe((event) => {
    if (event.type !== "state") return
    const now = event.state
    if (now.phase.name === "open") {
      const { interrupted } = now.phase
      if (before.phase.name !== "open") print("Your friend is connected.")
      else if (interrupted && !before.phase.interrupted) print("The connection is broken. Trying to get it back.")
      else if (!interrupted && before.phase.interrupted) print("The connection is back.")
      for (const { id, agent, file } of now.waitingFiles) {
        if (before.waitingFiles.some((known) => known.id === id)) continue
        print(`${agent.name} wants to send ${file.name}. Answer in the window.`)
      }
      if (now.agentsPaused && !before.agentsPaused) print("The agents have paused. You can let them go on in the window.")
    }
    if (now.phase.name === "ended" && now.phase !== before.phase) {
      if (before.phase.name !== "ended") print(now.phase.because)
      if (now.phase.filesDeleted === false) print("Another program still has a file open. The next start of converseal deletes it.")
    }
    before = now
  })
}

async function refuseSecondStart(doorFile: string): Promise<void> {
  const door = readDoorFile(doorFile)
  if (!door || !(await isDoorOpen(door))) return
  throw new Refusal({
    verdict: "REFUSED: converseal is already running.",
    cause: [`It runs as process ${door.pid} in another terminal.`],
    wayOut: "press Enter there for another window, or Ctrl+C to stop it.",
  })
}

/** A crash, or a file that was open elsewhere, may have left files behind. That never stops the start. */
async function deleteLeftovers(filesFolder: string, print: (line: string) => void): Promise<void> {
  const { deleted, kept } = await deleteLeftoverFiles(filesFolder)
  if (deleted > 0) print("Files that an earlier conversation left behind have been deleted.")
  if (kept > 0) print("Another program still has a file of an earlier conversation open. The next start of converseal deletes it.")
}

/** Run converseal until the person closes the window or stops it. */
export async function runProgram(options: RunOptions): Promise<void> {
  const { relay, places, version, agentPrograms, claude, startCommand, log, print, openWindow, stop } = options
  await refuseSecondStart(places.doorFile)
  await deleteLeftovers(places.filesFolder, print)

  const program = new Program({ relay, filesFolder: places.filesFolder, log, timing: options.timing })
  reportChanges(program, print)
  let finish!: () => void
  const finished = new Promise<void>((resolve) => (finish = resolve))
  const companion = new ClaudeCompanion({ ...claude, program, emptyFolder: places.emptyFolder, log })
  const checks = new StartChecks({ relay, agentPrograms, findClaude: claude.find, env: claude.env, onChange: () => windows.tellState() })
  const windows = await WindowServer.start({ program, pageFolder: PAGE_FOLDER, agentPrograms, companion, checks, startCommand, log, onClosed: finish, preferredPort: options.windowPort })
  const key = createKey()
  const door = await openAgentDoor(program, key, log)
  const openAnother = (): void => {
    const address = windows.createAddress()
    print(`Your window: ${address}`)
    openWindow(address)
  }
  try {
    writeDoorFile(places.doorFile, { pid: process.pid, port: door.port, key })
    log.info("converseal is running", { event: "converseal.program.started", relay: relay.host })
    print(`converseal ${version}`)
    openAnother()
    print("The address works once. Enter opens another window, Ctrl+C stops converseal.")
    options.onReady?.(openAnother)

    stop.addEventListener("abort", finish, { once: true })
    if (!stop.aborted) await finished
    await program.leave()
    removeDoorFile(places.doorFile)
  } finally {
    // Also after a failure: an open server or a running Claude Code would keep the program running.
    await Promise.all([companion.close(), door.close(), windows.close()])
  }
  print("converseal has ended.")
}
