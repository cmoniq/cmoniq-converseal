import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { listBrowserCommands, openBrowser, runFirstThatWorks, type BrowserCommand } from "../src/open-browser.js"
import { makeTestFolder, until } from "./two-programs.js"

const ADDRESS = "http://127.0.0.1:4711/#code"
const folder = makeTestFolder()

/** A PATH with pretended browsers. Each writes down how it was called and ends with its exit code. */
function installBrowsers(exitCodes: Readonly<Record<string, number>>): { env: NodeJS.ProcessEnv; calls: () => string[] } {
  const path = mkdtempSync(join(folder, "path-"))
  const calls = join(path, "calls.txt")
  writeFileSync(calls, "")
  for (const [name, exitCode] of Object.entries(exitCodes)) {
    writeFileSync(join(path, name), `#!/bin/sh\necho "${name} $*" >> "${calls}"\nexit ${exitCode}\n`, { mode: 0o755 })
  }
  return { env: { PATH: path }, calls: () => readFileSync(calls, "utf8").trim().split("\n") }
}

const needsShellScripts = { skip: process.platform === "linux" ? false : "the pretended browsers are found by the names they have on Linux" }

test("the page opens in a window of its own when Chrome, Chromium or Edge is there, otherwise in a tab", needsShellScripts, async () => {
  const expected: [Readonly<Record<string, number>>, string[]][] = [
    [{ chromium: 0, "microsoft-edge": 0, "xdg-open": 0 }, [`chromium --app=${ADDRESS}`]],
    [{ "xdg-open": 0 }, [`xdg-open ${ADDRESS}`]],
    [{ "chromium-browser": 1, "xdg-open": 0 }, [`chromium-browser --app=${ADDRESS}`, `xdg-open ${ADDRESS}`]],
  ]
  for (const [browsers, commands] of expected) {
    const { env, calls } = installBrowsers(browsers)
    openBrowser(ADDRESS, env)
    await until(() => calls().length === commands.length && calls()[0] !== "")
    assert.deepEqual(calls(), commands)
  }
})

test("a browser that is missing or gives up at once makes room for the next one, and nobody comes after one that works", async () => {
  const calls = join(mkdtempSync(join(folder, "calls-")), "calls.txt")
  const pretendBrowser = (name: string, exitCode: number): BrowserCommand => {
    const work = `require("node:fs").appendFileSync(process.argv[1], ${JSON.stringify(`${name}\n`)}); process.exit(${exitCode})`
    return [process.execPath, "-e", work, calls]
  }
  runFirstThatWorks([[join(folder, "missing.exe")], pretendBrowser("gives up", 1), pretendBrowser("works", 0), pretendBrowser("too many", 0)], process.env)
  await until(() => existsSync(calls) && readFileSync(calls, "utf8").includes("works"))
  await sleep(100)
  assert.deepEqual(readFileSync(calls, "utf8").trim().split("\n"), ["gives up", "works"])
})

test("on Windows, Chrome and then Edge are looked for where they are installed", () => {
  const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }
  const commands = listBrowserCommands(ADDRESS, "win32", env)
  assert.deepEqual(commands[0], ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", `--app=${ADDRESS}`])
  assert.ok(commands.some(([program]) => program === "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"))
  assert.deepEqual(commands.at(-1), ["cmd.exe", "/c", "start", "", ADDRESS])
})

test("inside WSL and on a Mac the page opens in a tab of the usual browser", () => {
  assert.deepEqual(listBrowserCommands(ADDRESS, "linux", { WSL_DISTRO_NAME: "Ubuntu" })[0], ["wslview", ADDRESS])
  assert.deepEqual(listBrowserCommands(ADDRESS, "darwin", {}), [["open", ADDRESS]])
})
