import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { dirname, join } from "node:path"
import { PassThrough } from "node:stream"
import { test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { WebSocketServer } from "ws"
import { findPlaces } from "../src/program-places.js"
import { runCli } from "../src/run-cli.js"
import { findRelay } from "../src/settings.js"
import { StandInWindow } from "./stand-in-window.js"
import { makeTestFolder, until } from "./two-programs.js"

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url))
const folder = makeTestFolder()

/** The environment of a person whose home is a new, empty folder. */
function makeHome(): NodeJS.ProcessEnv & { HOME: string } {
  const home = mkdtempSync(join(folder, "home-"))
  const env = { XDG_CONFIG_HOME: join(home, ".config"), XDG_STATE_HOME: join(home, ".local", "state"), CODEX_HOME: join(home, ".codex") }
  return { ...env, PATH: process.env.PATH, HOME: home, USERPROFILE: home }
}

/** Run the real command, as a person does. */
function runInHome(word: string, env: NodeJS.ProcessEnv): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, [CLI, word], { env, encoding: "utf8" })
}

interface Session {
  readonly input: PassThrough
  readonly stop: AbortController
  readonly output: () => string
  readonly errors: () => string
  readonly code: Promise<number>
}

function startCli(words: readonly string[], { env = makeHome() as NodeJS.ProcessEnv, isTTY = false } = {}): Session {
  const [input, output, errors] = [new PassThrough(), new PassThrough(), new PassThrough()]
  const written = { output: "", errors: "" }
  output.on("data", (piece) => (written.output += String(piece)))
  errors.on("data", (piece) => (written.errors += String(piece)))
  const stop = new AbortController()
  const context = { env, input: Object.assign(input, { isTTY }), output: Object.assign(output, { isTTY }), errors, stop: stop.signal }
  return { input, stop, output: () => written.output, errors: () => written.errors, code: runCli(words, context) }
}

test("help and version are there at every level", async () => {
  for (const words of [["--help"], ["-h"], ["status", "--help"], ["mcp", "-h"]]) {
    const { code, output } = startCli(words)
    assert.equal(await code, 0)
    assert.match(output(), /^converseal: one window in which you, a friend and both your coding agents/)
  }
  const { code, output } = startCli(["--version"])
  assert.equal(await code, 0)
  assert.match(output(), /^\d+\.\d+\.\d+\n$/)
})

test("a word that makes no sense is refused with the nearest one, never ignored", async () => {
  const refusals: [string[], RegExp][] = [
    [["statsu"], /^REFUSED: "statsu" is no command of converseal\.\n {2}Known here: init, uninstall, status, doctor, mcp\.\n {2}Way out: did you mean "status"\?/],
    [["--realy", "wss://a.example"], /^REFUSED: "--realy" is no option of converseal\.[^]*did you mean "--relay"\?/],
    [["status", "--relay=wss://a.example"], /^REFUSED: "--relay" is no option of converseal\.\n {2}Known here: --json\./],
    [["init", "now"], /^REFUSED: "now" is no option of converseal\.\n {2}This command has no options\.\n {2}Way out: see converseal --help\./],
  ]
  for (const [words, refusal] of refusals) {
    const { code, errors, output } = startCli(words)
    assert.equal(await code, 2, words.join(" "))
    assert.match(errors(), refusal)
    assert.equal(output(), "")
  }
})

test("an agent that starts converseal itself gets no window", async () => {
  const { code, errors } = startCli([])
  assert.equal(await code, 1)
  assert.match(errors(), /^REFUSED: converseal is opened by a person in a terminal\.\n {2}This is not an interactive terminal\. An agent can't open or end a conversation\./)
  assert.match(errors(), /Way out: run converseal in a terminal window of your own, on Windows in the Command Prompt\. Agents use/)
})

test("a person opens a window, another one with Enter, and stops converseal in the terminal", async () => {
  const env = makeHome()
  const { input, stop, output, code } = startCli(["--no-open", "--relay", "ws://127.0.0.1:9"], { env, isTTY: true })
  await until(() => output().includes("Ctrl+C stops converseal."))
  const status = startCli(["status", "--json"], { env })
  assert.equal(await status.code, 0)
  assert.deepEqual(JSON.parse(status.output()), { running: true, conversation: "none" })
  input.write("\n")
  await until(() => output().split("Your window: http://127.0.0.1:").length === 3)
  stop.abort()
  assert.equal(await code, 0)
  assert.match(output(), /converseal has ended\.\n$/)
  const later = startCli(["status"], { env })
  assert.equal(await later.code, 0)
  assert.equal(later.output(), "converseal is not running.\n")
})

const needsSignals = { skip: process.platform === "win32" ? "Windows can't press Ctrl+C for another program" : false }

test("the command ends although the connection to the relay died without a word", needsSignals, async (t) => {
  // It takes the call and then goes silent, as a relay does after the Wi-Fi is gone.
  const relay = new WebSocketServer({ host: "127.0.0.1", port: 0 })
  relay.on("connection", (line) => line.pause())
  await once(relay, "listening")
  const address = `ws://127.0.0.1:${(relay.address() as AddressInfo).port}`
  const pretendTerminal = "data:text/javascript,process.stdin.isTTY = process.stdout.isTTY = true"
  const command = spawn(process.execPath, ["--import", pretendTerminal, CLI, "--no-open", "--relay", address], { env: makeHome() })
  t.after(() => {
    command.kill("SIGKILL")
    for (const line of relay.clients) line.terminate()
    relay.close()
  })
  let output = ""
  command.stdout.on("data", (piece) => (output += String(piece)))
  await until(() => output.includes("Ctrl+C stops converseal."))
  const window = await StandInWindow.open(/http:\S+/.exec(output)![0])
  const called = once(relay, "connection")
  await window.call("POST /api/start")
  await called

  const ended = once(command, "exit")
  command.kill("SIGINT")
  const [code] = await Promise.race([ended, sleep(5_000, ["still running after 5 seconds"], { ref: false })])
  assert.match(output, /converseal has ended\.\n$/)
  assert.equal(code, 0)
})

test("a start that fails says why and leaves nothing running", async () => {
  const env = makeHome()
  writeFileSync(join(env.HOME, "a-file"), "")
  const { code, errors } = startCli(["--no-open"], { env: { ...env, XDG_STATE_HOME: join(env.HOME, "a-file") }, isTTY: true })
  // A server that stayed open would keep this test from ending.
  assert.equal(await code, 1)
  assert.match(errors(), /ENOTDIR|EEXIST|ENOENT/)
})

test("the relay comes from the option, the environment, the settings file or the default, in this order", () => {
  const { configFile } = findPlaces(makeHome())
  const env = { CONVERSEAL_RELAY: "wss://environment.example" }
  assert.equal(findRelay({ env: {}, configFile }).host, "converseal.cmoniq.eu")
  mkdirSync(dirname(configFile), { recursive: true })
  writeFileSync(configFile, '{ "relay": "wss://file.example" }')
  assert.equal(findRelay({ env: {}, configFile }).host, "file.example")
  assert.equal(findRelay({ env, configFile }).host, "environment.example")
  assert.equal(findRelay({ relayOption: "wss://option.example", env, configFile }).host, "option.example")
  assert.equal(findRelay({ relayOption: "ws://localhost:8787", env, configFile }).host, "localhost:8787")
})

test("a relay that can't work is refused with the reason and the place it was named", () => {
  const { configFile } = findPlaces(makeHome())
  const refusals: [string, RegExp][] = [
    ["converseal", /^Refusal: REFUSED: --relay names no relay\.\n {2}"converseal" is not an address\./],
    ["https://a.example", /https:\/\/a\.example begins with "https:\/\/" and not with "wss:\/\/"/],
    ["ws://a.example", /ws:\/\/a\.example is not encrypted\. "ws:\/\/" is only allowed for a relay on this computer/],
    ["wss://a.example/room", /has a path\. The address of a relay ends after its name/],
  ]
  for (const [relayOption, refusal] of refusals) assert.throws(() => findRelay({ relayOption, env: {}, configFile }), refusal)
  mkdirSync(dirname(configFile), { recursive: true })
  writeFileSync(configFile, "{ relay: ")
  assert.throws(() => findRelay({ env: {}, configFile }), (error: Error) => error.message.includes(configFile), "a broken settings file is named, not skipped")
})

test("init offers the tools to the installed agent programs, and uninstall takes only them out again", () => {
  const env = makeHome()
  const claudeFile = join(env.HOME, ".claude.json")
  const nothingFound = runInHome("init", env)
  assert.equal(nothingFound.status, 1)
  assert.match(nothingFound.stderr, /^REFUSED: converseal found no agent program on this computer\.[^]*add this MCP server to its settings: \{"converseal":\{"command":/)
  assert.equal(existsSync(join(env.HOME, ".config", "cmoniq")), false, "a refusal leaves nothing behind")

  mkdirSync(join(env.HOME, ".claude", "plugins"), { recursive: true })
  mkdirSync(join(env.HOME, ".codex"))
  writeFileSync(join(env.HOME, ".codex", "installation_id"), "1")
  writeFileSync(claudeFile, JSON.stringify({ mcpServers: { other: { command: "other" } } }))
  const run = (word: string): string => {
    const { status, stdout, stderr } = runInHome(word, env)
    assert.equal(status, 0, stderr)
    return stdout
  }
  const readServers = (): Record<string, { command: string; args?: string[] }> => JSON.parse(readFileSync(claudeFile, "utf8")).mcpServers
  assert.match(run("init"), /Start your agent program again, so that it finds the tools\./)
  const { command, args } = readServers().converseal!
  assert.deepEqual([command, args], [process.execPath, [CLI, "mcp"]])
  assert.match(readFileSync(join(env.HOME, ".codex", "config.toml"), "utf8"), /converseal/)
  run("init")
  assert.deepEqual(Object.keys(readServers()).sort(), ["converseal", "other"], "a second time changes nothing")
  assert.match(run("uninstall"), /npm uninstall --global @cmoniq\/cmoniq-converseal/)
  assert.deepEqual(Object.keys(readServers()), ["other"])
  assert.equal(existsSync(join(env.HOME, ".codex", "config.toml")) && readFileSync(join(env.HOME, ".codex", "config.toml"), "utf8").includes("converseal"), false)
})

test("refuses missing/flag-like --relay value, unknown command before --help, and extra --version args", async () => {
  for (const words of [
    ["doctor", "--relay", "--json"],
    ["doctor", "--relay"],
    ["bogus", "--help"],
    ["--version", "--bogus"],
  ]) {
    const { code, errors, output } = startCli(words)
    assert.equal(await code, 2, words.join(" "))
    assert.match(errors(), /^REFUSED:/)
    assert.equal(output(), "")
  }
  const subHelp = startCli(["status", "--help"])
  assert.equal(await subHelp.code, 0)
  assert.match(subHelp.output(), /converseal status \[--json\]/)
})

test("help and init clarify Windows PowerShell shims and agent-vs-window boundary", async () => {
  const help = startCli(["--help"])
  assert.equal(await help.code, 0)
  for (const part of ["Restricted", "converseal.ps1", "converseal.cmd", "Set-ExecutionPolicy -Scope CurrentUser RemoteSigned", "reinstalls recreate it"]) {
    assert.ok(help.output().includes(part), part)
  }

  const env = makeHome()
  mkdirSync(join(env.HOME, ".claude", "plugins"), { recursive: true })
  writeFileSync(join(env.HOME, ".claude.json"), JSON.stringify({ mcpServers: {} }))
  const initResult = runInHome("init", env)
  assert.equal(initResult.status, 0, initResult.stderr)
  assert.match(initResult.stdout, /agent's own IDE\/CLI chat — not inside the converseal window/)
})
