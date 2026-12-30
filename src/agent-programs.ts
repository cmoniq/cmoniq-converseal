import { accessSync, constants, realpathSync } from "node:fs"
import { delimiter, join } from "node:path"
import { cmoniqToolsPath, readCmoniqToolEntry } from "@cmoniq/cmoniq-config"
import {
  desiredMcpServersForIde,
  detectInstalledIdes,
  hasToolPermissions,
  mcpDriftForIde,
  openCodeMcpEntry,
  resolveMcpServerForIde,
} from "@cmoniq/cmoniq-ide-adapter"
import { makeAgentName } from "./conversation/notes.js"
import { makeDeclaration, makePortableDeclaration, setUpAgents, TOOL, type SetUpOptions } from "./set-up-agents.js"
import type { AgentProgram } from "./window/window-protocol.js"

type Ide = ReturnType<typeof detectInstalledIdes>[number]

/** makeAgentName("opencode") would be "Opencode". */
const NAMES: Partial<Record<Ide, string>> = { opencode: "OpenCode" }

function resolveRealPath(path: string): string | undefined {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** True when the first executable `command` on `env.PATH` resolves to the exact same file as `cliPath`. */
function pathCommandMatchesCli(command: string, cliPath: string, env: NodeJS.ProcessEnv): boolean {
  const expected = resolveRealPath(cliPath)
  if (!expected) return false
  const pathValue = env.PATH ?? ""
  const extensions = process.platform === "win32" ? (env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";") : [""]
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue
    for (const ext of extensions) {
      const candidate = join(dir, ext ? `${command}${ext}` : command)
      try {
        accessSync(candidate, constants.X_OK)
      } catch {
        continue
      }
      return resolveRealPath(candidate) === expected
    }
  }
  return false
}

/** The agent programs of this computer, and the click that sets them up. */
export class AgentPrograms {
  private readonly setUpNow = new Set<Ide>()
  private known: readonly AgentProgram[]

  constructor(private readonly options: SetUpOptions) {
    this.known = this.look()
  }

  /** As of the last look. The settings are not read for every message. */
  list(): readonly AgentProgram[] {
    return this.known
  }

  lookAgain(): void {
    this.known = this.look()
  }

  /** Offer the tools to all of them, like `converseal init`. */
  setUp(): void {
    const before = this.findIncomplete()
    if (setUpAgents(this.options) !== 0) throw new Error("Not every agent program could be set up. The terminal says why.")
    for (const ide of before) this.setUpNow.add(ide)
    this.lookAgain()
  }

  private findIncomplete(): readonly Ide[] {
    return detectInstalledIdes(this.options.env).filter((ide) => !this.isWired(ide) || !this.isAllowed(ide))
  }

  /** The program starts exactly this converseal, and not one that was installed somewhere else before. */
  private isWired(ide: Ide): boolean {
    const { env, cliPath } = this.options
    const declared = readCmoniqToolEntry(cmoniqToolsPath(env), TOOL)?.mcpServer
    if (
      JSON.stringify(declared) === JSON.stringify(makeDeclaration(this.options)) &&
      mcpDriftForIde(ide, env, desiredMcpServersForIde(ide, env, TOOL)).drifted.length === 0
    ) {
      return true
    }
    if (!pathCommandMatchesCli(TOOL, cliPath, env)) return false
    return mcpDriftForIde(ide, env, [resolveMcpServerForIde(TOOL, makePortableDeclaration(), ide)]).drifted.length === 0
  }

  /** Whether the program uses the tools without asking. Settings that nobody can read allow nothing. */
  private isAllowed(ide: Ide): boolean {
    try {
      return hasToolPermissions(TOOL, ide, this.options.env)
    } catch {
      return false
    }
  }

  private look(): readonly AgentProgram[] {
    const { env } = this.options
    return detectInstalledIdes(env).map((ide) => {
      const name = NAMES[ide] ?? makeAgentName(ide)
      if (this.isWired(ide) && !this.isAllowed(ide)) return { name, state: "not-allowed" }
      if (this.isWired(ide)) return { name, state: this.setUpNow.has(ide) ? "start-again" : "ready" }
      const [server] = this.setUpNow.has(ide) && ide === "opencode" ? desiredMcpServersForIde(ide, env, TOOL) : []
      return server ? { name, state: "add-by-hand", textToAdd: `"${TOOL}": ${JSON.stringify(openCodeMcpEntry(server))}` } : { name, state: "not-set-up" }
    })
  }
}
