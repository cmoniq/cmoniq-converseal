import { execFile } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, isAbsolute, join } from "node:path"
import { homeDir } from "@cmoniq/cmoniq-config"

const CHECK_WITHIN_MS = 15_000

/** The program and the words that come before all others. */
export type ClaudeCommand = readonly [string, ...string[]]

function canRun(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Find the installed Claude Code. */
export function findClaude(env: NodeJS.ProcessEnv): ClaudeCommand | undefined {
  const folders = (env.PATH ?? "").split(delimiter).filter(isAbsolute)
  // The installer of Claude Code puts it here, and on Windows the folder is often missing in the PATH.
  folders.push(join(homeDir(env), ".local", "bin"))
  const names =
    process.platform === "win32"
      ? // npm puts a script into the PATH that only a shell can start. The program lies next to it.
        ["claude.exe", join("node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")]
      : ["claude"]
  const found = folders.flatMap((folder) => names.map((name) => join(folder, name))).find(canRun)
  return found === undefined ? undefined : [found]
}

/** Ask Claude Code whether somebody is logged in. An answer that makes no sense is no "no". */
export function askForLogin([file, ...words]: ClaudeCommand, env: NodeJS.ProcessEnv): Promise<boolean | undefined> {
  return new Promise((resolve) => {
    execFile(file, [...words, "auth", "status"], { env, timeout: CHECK_WITHIN_MS, windowsHide: true }, (_error, output) => {
      try {
        const { loggedIn } = JSON.parse(output) as { loggedIn?: unknown }
        resolve(typeof loggedIn === "boolean" ? loggedIn : undefined)
      } catch {
        resolve(undefined)
      }
    })
  })
}
