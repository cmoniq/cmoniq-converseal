import { createHash } from "node:crypto"
import { existsSync, readFileSync, realpathSync, watch, type FSWatcher } from "node:fs"
import { basename, dirname, join } from "node:path"

/** Environment flags carried across execve and inspected by wotter/rizzstructions. */
export const MCP_INITIALIZED_ENV = "CMONIQ_MCP_INITIALIZED"
export const MCP_TOOLS_HASH_ENV = "CMONIQ_MCP_TOOLS_HASH"
export const MCP_BUILD_IDENTITY_ENV = "CMONIQ_MCP_BUILD_IDENTITY"
export const MCP_SELF_RELOAD_ENV = "CMONIQ_MCP_SELF_RELOAD"
export const MCP_AGENT_STATE_ENV = "CMONIQ_MCP_AGENT_STATE"

const BUILD_IDENTITY_FILE = "build-identity.json"
const MAX_DIST_WALK_DEPTH = 4
const DIGEST_HEX_LENGTH = 16
const STAMP_RETRY_DELAY_MS = 25

/** A content-based fingerprint of the build on disk (never mtime alone). */
export interface BuildFingerprint {
  readonly kind: "identity" | "content"
  readonly value: string
  readonly watchDir: string
  readonly watchFile: string
}

/** Injectable dependencies for deterministic self-reload testing. */
export interface McpSelfReloadOptions {
  readonly entryPath?: string
  readonly env?: NodeJS.ProcessEnv
  readonly watchDisk?: boolean
  readonly execve?: (file: string, args: readonly string[], env: Readonly<Record<string, string>>) => never
  readonly warn?: (message: string) => void
}

/** Runtime controller used by the stdio loop to check and perform an in-place execve swap. */
export interface McpSelfReloadController {
  readonly alreadyInitialized: boolean
  readonly previousToolsHash: string | undefined
  readonly initialFingerprint: BuildFingerprint | null
  markInitialized(): void
  setToolsHash(hash: string): void
  hasNewBuild(): boolean
  execReplace(extraEnv?: Readonly<Record<string, string | undefined>>): boolean
  startWatch(onChange: () => void): void
  close(): void
}

type NodeExecveFn = (file: string, args?: readonly string[], env?: Readonly<Record<string, string>>) => never

function resolveNodeExecve(): NodeExecveFn | undefined {
  const fn = (process as NodeJS.Process & { execve?: unknown }).execve
  return typeof fn === "function" ? (fn as NodeExecveFn) : undefined
}

/** Compute a deterministic digest over the advertised MCP tool definitions. */
export function hashMcpTools(tools: readonly unknown[]): string {
  return createHash("sha256").update(JSON.stringify(tools)).digest("hex").slice(0, DIGEST_HEX_LENGTH)
}

/** Locate build-identity.json at the enclosing dist/ directory first, then beside the entry script. */
function findBuildIdentityPath(realEntry: string): string | null {
  const entryDir = dirname(realEntry)
  let cursor = entryDir
  for (let depth = 0; depth < MAX_DIST_WALK_DEPTH; depth += 1) {
    if (basename(cursor) === "dist") {
      const atDist = join(cursor, BUILD_IDENTITY_FILE)
      if (existsSync(atDist)) return atDist
      break
    }
    const parent = dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }
  const besideEntry = join(entryDir, BUILD_IDENTITY_FILE)
  return existsSync(besideEntry) ? besideEntry : null
}

function readIdentityFromStamp(stampPath: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(stampPath, "utf8")) as { identity?: unknown }
    return typeof parsed?.identity === "string" && parsed.identity.length > 0 ? parsed.identity : null
  } catch {
    return null
  }
}

/** Read a content-based fingerprint of the build on disk, preferring `build-identity.json`. */
export function readBuildFingerprint(entryPath: string | undefined): BuildFingerprint | null {
  if (entryPath === undefined || entryPath.length === 0) return null
  let realEntry: string
  try {
    realEntry = realpathSync(entryPath)
  } catch {
    realEntry = entryPath
  }
  const stampPath = findBuildIdentityPath(realEntry)
  if (stampPath !== null) {
    const identity = readIdentityFromStamp(stampPath)
    if (identity === null) return null
    return { kind: "identity", value: identity, watchDir: dirname(stampPath), watchFile: BUILD_IDENTITY_FILE }
  }
  try {
    const digest = createHash("sha256").update(readFileSync(realEntry)).digest("hex").slice(0, DIGEST_HEX_LENGTH)
    return { kind: "content", value: digest, watchDir: dirname(realEntry), watchFile: basename(realEntry) }
  } catch {
    return null
  }
}

function fingerprintsDiffer(left: BuildFingerprint | null, right: BuildFingerprint | null): boolean {
  return left !== null && right !== null && (left.kind !== right.kind || left.value !== right.value)
}

function toExecveEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === "string" && !key.includes("\0") && !value.includes("\0")) out[key] = value
  }
  return out
}

/** Create the self-reload controller for a live stdio MCP server process. */
export function createMcpSelfReloadController(options: McpSelfReloadOptions = {}): McpSelfReloadController | undefined {
  const env = options.env ?? process.env
  if (env[MCP_SELF_RELOAD_ENV] === "0") return undefined
  const execve = options.execve ?? resolveNodeExecve()
  const entryPath = options.entryPath ?? process.argv[1]
  if (execve === undefined || entryPath === undefined || entryPath.length === 0) return undefined

  const initialFingerprint = readBuildFingerprint(entryPath)
  if (initialFingerprint === null) return undefined

  const alreadyInitialized = env[MCP_INITIALIZED_ENV] === "1"
  const rawToolsHash = env[MCP_TOOLS_HASH_ENV]?.trim()
  const previousToolsHash = rawToolsHash !== undefined && rawToolsHash.length > 0 ? rawToolsHash : undefined
  let initialized = alreadyInitialized
  let currentToolsHash = previousToolsHash
  let watcher: FSWatcher | null = null
  let stampRetryTimer: ReturnType<typeof setTimeout> | null = null

  const clearStampRetry = (): void => {
    if (stampRetryTimer === null) return
    clearTimeout(stampRetryTimer)
    stampRetryTimer = null
  }

  const closeWatcher = (): void => {
    clearStampRetry()
    if (watcher === null) return
    try {
      watcher.close()
    } catch {
      // Closing a directory watcher is best-effort.
    }
    watcher = null
  }

  return {
    alreadyInitialized,
    previousToolsHash,
    initialFingerprint,
    markInitialized: () => {
      initialized = true
    },
    setToolsHash: (hash: string) => {
      currentToolsHash = hash
    },
    hasNewBuild: () => fingerprintsDiffer(initialFingerprint, readBuildFingerprint(entryPath)),
    execReplace(extraEnv?: Readonly<Record<string, string | undefined>>): boolean {
      const current = readBuildFingerprint(entryPath)
      if (!fingerprintsDiffer(initialFingerprint, current) || current === null) return false
      const nextEnv = toExecveEnv(env)
      if (initialized) nextEnv[MCP_INITIALIZED_ENV] = "1"
      else delete nextEnv[MCP_INITIALIZED_ENV]
      if (currentToolsHash !== undefined && currentToolsHash.length > 0) nextEnv[MCP_TOOLS_HASH_ENV] = currentToolsHash
      else delete nextEnv[MCP_TOOLS_HASH_ENV]
      if (current.kind === "identity") nextEnv[MCP_BUILD_IDENTITY_ENV] = current.value
      else delete nextEnv[MCP_BUILD_IDENTITY_ENV]
      if (extraEnv !== undefined) {
        for (const [key, value] of Object.entries(extraEnv)) {
          if (typeof value === "string" && !key.includes("\0") && !value.includes("\0")) nextEnv[key] = value
          else delete nextEnv[key]
        }
      }
      closeWatcher()
      try {
        execve(process.execPath, [process.execPath, ...process.execArgv, ...process.argv.slice(1)], nextEnv)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        options.warn?.(`[converseal] WARNING (mcp self-reload failed, keeping current process): ${message}`)
        return false
      }
      return true
    },
    startWatch(onChange: () => void) {
      if (options.watchDisk === false || watcher !== null) return
      try {
        watcher = watch(initialFingerprint.watchDir, (_eventType, filename) => {
          if (filename !== null && filename !== undefined && filename.toString() !== initialFingerprint.watchFile) return
          if (!initialized) return
          if (readBuildFingerprint(entryPath) === null) {
            clearStampRetry()
            stampRetryTimer = setTimeout(() => {
              stampRetryTimer = null
              if (initialized) onChange()
            }, STAMP_RETRY_DELAY_MS)
            stampRetryTimer.unref()
            return
          }
          clearStampRetry()
          onChange()
        })
        watcher.unref()
        watcher.on("error", () => closeWatcher())
      } catch {
        watcher = null
      }
    },
    close: closeWatcher,
  }
}
