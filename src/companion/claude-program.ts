import { execFile } from "node:child_process"
import { accessSync, constants, statSync } from "node:fs"
import { delimiter, isAbsolute, join } from "node:path"
import { homeDir, prepareCommandInvocation, resolveWindowsExecutable } from "@cmoniq/cmoniq-config"
import { connectTo } from "@cmoniq/cmoniq-logging"

const CHECK_WITHIN_MS = 15_000
const WIN32_ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/

/** The program and the words that come before all others. */
export type ClaudeCommand = readonly [string, ...string[]]

function canRun(path: string, platform: NodeJS.Platform): boolean {
  try {
    if (platform === "win32") return statSync(path).isFile()
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** Find the installed Claude Code. */
export function findClaude(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): ClaudeCommand | undefined {
  const sep = platform === "win32" ? ";" : delimiter
  const isAbs = (entry: string): boolean => (platform === "win32" ? WIN32_ABS_PATH_RE.test(entry) : isAbsolute(entry))
  const folders = (env.PATH ?? "").split(sep).filter(isAbs)
  // The installer of Claude Code puts it here, and on Windows the folder is often missing in the PATH.
  const localBin = join(homeDir(env), ".local", "bin")
  folders.push(localBin)
  const names =
    platform === "win32"
      ? // Prefer native claude.exe directly when present; fall back to PATHEXT (.cmd/.bat) shim below.
        ["claude.exe", join("node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe")]
      : ["claude"]
  const found = folders.flatMap((folder) => names.map((name) => join(folder, name))).find((p) => canRun(p, platform))
  if (found !== undefined) return [found]
  if (platform === "win32") {
    const shim =
      resolveWindowsExecutable("claude", env) ?? resolveWindowsExecutable(join(localBin, "claude"), env)
    if (shim !== undefined) return [shim]
  }
  return undefined
}

/** Ask Claude Code whether somebody is logged in. An answer that makes no sense is no "no". */
export function askForLogin([file, ...words]: ClaudeCommand, env: NodeJS.ProcessEnv): Promise<boolean | undefined> {
  const prepared = prepareCommandInvocation(file, [...words, "auth", "status"], { env })
  return new Promise((resolve) => {
    connectTo("agents", "cli")
    execFile(
      prepared.command,
      [...prepared.args],
      {
        env,
        timeout: CHECK_WITHIN_MS,
        windowsVerbatimArguments: prepared.windowsVerbatimArguments,
        windowsHide: true,
      },
      (_error, output) => {
        try {
          const { loggedIn } = JSON.parse(output) as { loggedIn?: unknown }
          resolve(typeof loggedIn === "boolean" ? loggedIn : undefined)
        } catch {
          resolve(undefined)
        }
      },
    )
  })
}
