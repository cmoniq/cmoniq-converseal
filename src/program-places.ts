import { join } from "node:path"
import { xdgConfigHome, xdgStateHome } from "@cmoniq/cmoniq-config"

/** Where converseal keeps its few files. */
export interface ProgramPlaces {
  /** The settings of the user. */
  readonly configFile: string
  /** The files of the running conversation. Empty whenever no conversation is open. */
  readonly filesFolder: string
  /** Always empty: here runs a Claude Code that may not read files. */
  readonly emptyFolder: string
  /** Tells the tools of agents where the running program is. Exists only while it runs. */
  readonly doorFile: string
}

export function findPlaces(env: NodeJS.ProcessEnv): ProgramPlaces {
  const stateFolder = join(xdgStateHome(env), "converseal")
  return {
    configFile: join(xdgConfigHome(env), "converseal", "config.json"),
    filesFolder: join(stateFolder, "files"),
    emptyFolder: join(stateFolder, "empty"),
    doorFile: join(stateFolder, "agent-door.json"),
  }
}
