import { spawn } from "node:child_process"
import { win32 } from "node:path"

/** A program and its arguments. */
export type BrowserCommand = readonly [program: string, ...args: string[]]

/**
 * The browsers that can show a page in a window of its own, without tabs and address bar.
 *
 * Edge comes last: it is part of Windows, so whoever has another one of these has chosen it.
 */
const WINDOW_BROWSERS_ON_LINUX = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
  "microsoft-edge-stable",
] as const
const WINDOW_BROWSERS_ON_WINDOWS = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe"] as const

/** The variables that name the folders of installed programs on Windows. The last one is for one person only. */
const PROGRAM_FOLDERS_ON_WINDOWS = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] as const

/** A browser that ends with an error so soon has shown nothing. */
const GAVE_UP_WITHIN_MS = 3_000

function findWindowBrowsers(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly string[] {
  if (platform === "win32") {
    const folders = PROGRAM_FOLDERS_ON_WINDOWS.flatMap((name) => env[name] ?? [])
    return WINDOW_BROWSERS_ON_WINDOWS.flatMap((program) => folders.map((folder) => win32.join(folder, program)))
  }
  // Inside WSL the browser of the person runs on Windows, out of reach of these names.
  return platform === "linux" && !env.WSL_DISTRO_NAME ? WINDOW_BROWSERS_ON_LINUX : []
}

function listTabCommands(address: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly BrowserCommand[] {
  const onWindows: BrowserCommand = ["cmd.exe", "/c", "start", "", address]
  if (platform === "win32") return [onWindows]
  if (platform === "darwin") return [["open", address]]
  const onLinux: BrowserCommand = ["xdg-open", address]
  return env.WSL_DISTRO_NAME ? [["wslview", address], onWindows, onLinux] : [onLinux]
}

/** The commands that show an address: in a window of its own if possible, otherwise in a tab. */
export function listBrowserCommands(address: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): readonly BrowserCommand[] {
  const inWindow = findWindowBrowsers(platform, env).map((browser): BrowserCommand => [browser, `--app=${address}`])
  return [...inWindow, ...listTabCommands(address, platform, env)]
}

/** Run the first of these commands that works: the next one follows when one is missing or gives up at once. */
export function runFirstThatWorks([next, ...rest]: readonly BrowserCommand[], env: NodeJS.ProcessEnv): void {
  if (!next) return
  const [program, ...args] = next
  const startedAt = Date.now()
  // connection: outside — the browser
  const browser = spawn(program, args, { detached: true, stdio: "ignore", env })
  browser.on("error", () => runFirstThatWorks(rest, env))
  browser.on("exit", (code) => {
    if (code !== 0 && Date.now() - startedAt < GAVE_UP_WITHIN_MS) runFirstThatWorks(rest, env)
  })
  browser.unref()
}

/**
 * Show an address to the person.
 *
 * It may fail silently, for example without a desktop: the terminal shows the address as well.
 */
export function openBrowser(address: string, env: NodeJS.ProcessEnv): void {
  runFirstThatWorks(listBrowserCommands(address, process.platform, env), env)
}
