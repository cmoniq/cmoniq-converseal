import { readFileSync } from "node:fs"
import type { Readable, Writable } from "node:stream"
import { fileURLToPath } from "node:url"
import { createLogger, type Logger } from "@cmoniq/cmoniq-logging"
import { AgentPrograms } from "./agent-programs.js"
import { AGENT_ID_VARIABLE, AgentTools, parseAgentToolsSnapshot } from "./agents/agent-tools.js"
import { callDoor, readDoorFile } from "./agents/door-client.js"
import { createMcpSelfReloadController, MCP_AGENT_STATE_ENV } from "./agents/mcp-self-reload.js"
import { serveMcp } from "./agents/mcp-server.js"
import { findClaude } from "./companion/claude-program.js"
import { runDoctor } from "./doctor.js"
import { openBrowser } from "./open-browser.js"
import { findPlaces } from "./program-places.js"
import { findNearest, Refusal } from "./refusal.js"
import { runProgram } from "./run-program.js"
import { makeServerEntry, removeFromAgents, setUpAgents, type SetUpOptions } from "./set-up-agents.js"
import { DEFAULT_RELAY, findRelay, RELAY_VARIABLE } from "./settings.js"
import { StartChecks } from "./start-checks.js"
import type { StartCommand } from "./window/window-protocol.js"

/** The exit code for a command line that makes no sense. */
const WRONG_USAGE = 2

/** The browser remembers by address whether converseal may notify, so the window keeps its address from start to start. */
const WINDOW_PORT = 26_637

const USAGE = `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal              Open the window. There you start a conversation or join one.
  converseal init         Offer the four tools of converseal to the agent programs on this computer, and allow them.
  converseal uninstall    Take them out again.
  converseal status       Say whether converseal is running and whether a friend is connected.
  converseal doctor       Check the relay, the permissions of your agent programs and the login of Claude Code.
  converseal mcp          Serve the tools to an agent program. The agent program starts this itself.

Options:
  --relay <address>   Use another relay. Default: ${DEFAULT_RELAY}
  --no-open           Only print the address of the window.
  --json              Print the answer of status or doctor as JSON.
  --help, -h          Print this usage (or usage for one command).
  --version, -V       Print the version of converseal.

Settings: ${RELAY_VARIABLE} in the environment, or "relay" in ~/.config/converseal/config.json.
Windows PowerShell: if Restricted execution policy blocks converseal.ps1, run converseal.cmd, use Command Prompt, or run "Set-ExecutionPolicy -Scope CurrentUser RemoteSigned" (do not delete or rename converseal.ps1; npm reinstalls recreate it).
`

const COMMANDS = ["init", "uninstall", "status", "doctor", "mcp"] as const
type Command = "open" | (typeof COMMANDS)[number]

const COMMAND_USAGE: Readonly<Record<(typeof COMMANDS)[number], string>> = {
  init: `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal init

Offer the four tools of converseal to the agent programs on this computer, and allow them.
Options: --help, -h
`,
  uninstall: `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal uninstall

Take the tools of converseal out of the agent programs on this computer.
Options: --help, -h
`,
  status: `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal status [--json]

Say whether converseal is running and whether a friend is connected.
Options: --json, --help, -h
`,
  doctor: `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal doctor [--relay <address>] [--json]

Check the relay, the permissions of your agent programs and the login of Claude Code.
Options: --relay <address>, --json, --help, -h
`,
  mcp: `converseal: one window in which you, a friend and both your coding agents solve a problem together.

Usage:
  converseal mcp

Serve the tools to an agent program. The agent program starts this itself.
Options: --help, -h
`,
}

/** The options of every command. An option at the wrong place is refused, not ignored. */
const OPTIONS_OF: Readonly<Record<Command, readonly string[]>> = {
  open: ["--relay", "--no-open"],
  init: [],
  uninstall: [],
  status: ["--json"],
  doctor: ["--relay", "--json"],
  mcp: [],
}

interface CommandLine {
  readonly command: Command
  readonly options: ReadonlyMap<string, string>
}

function refuseWord(kind: "command" | "option", word: string, known: readonly string[]): Refusal {
  const nearest = findNearest(word, known)
  return new Refusal({
    verdict: `REFUSED: "${word}" is no ${kind} of converseal.`,
    cause: [known.length > 0 ? `Known here: ${known.join(", ")}.` : "This command has no options."],
    wayOut: nearest === undefined ? "see converseal --help." : `did you mean "${nearest}"?`,
  })
}

function readCommandLine(words: readonly string[]): CommandLine {
  const named = words.find((word) => !word.startsWith("-"))
  const isCommand = named !== undefined && words[0] === named
  if (isCommand && !(COMMANDS as readonly string[]).includes(named)) throw refuseWord("command", named, COMMANDS)
  const command = isCommand ? (named as Command) : "open"
  const known = OPTIONS_OF[command]
  const options = new Map<string, string>()
  const rest = words.slice(isCommand ? 1 : 0)
  while (rest.length > 0) {
    const [option, value] = splitOption(rest.shift()!)
    if (!known.includes(option)) throw refuseWord("option", option, known)
    if (option === "--relay") {
      const relayValue = value ?? rest.shift()
      if (relayValue === undefined || relayValue.length === 0 || relayValue.startsWith("-")) {
        const prefix = command === "open" ? "converseal" : `converseal ${command}`
        throw new Refusal({
          verdict: 'REFUSED: "--relay" needs a relay address.',
          cause: [relayValue ? `Got "${relayValue}" instead of a relay address.` : "No relay address followed --relay."],
          wayOut: `pass a relay address after --relay, e.g. "${prefix} --relay ${DEFAULT_RELAY}".`,
        })
      }
      options.set(option, relayValue)
    } else {
      if (value !== undefined) throw refuseWord("option", `${option}=${value}`, known)
      options.set(option, "")
    }
  }
  return { command, options }
}

/** `--relay=wss://…` means the same as `--relay wss://…`. */
function splitOption(word: string): [string, string?] {
  const at = word.indexOf("=")
  return at === -1 ? [word] : [word.slice(0, at), word.slice(at + 1)]
}

interface Manifest {
  readonly name: string
  readonly version: string
  /** Set until converseal is published on npm. */
  readonly private?: boolean
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as Manifest
}

/** What a friend runs to meet this program: the same version, at the same relay. */
export function makeStartCommand({ name, version, private: isPrivate = false }: Manifest, relay: URL): StartCommand {
  const start = isPrivate ? "converseal" : `npx --yes ${name}@${version}`
  const isDefaultRelay = relay.href === new URL(DEFAULT_RELAY).href
  return { command: isDefaultRelay ? start : `${start} --relay ${relay.href}`, needsPackageFile: isPrivate }
}

export interface CliContext {
  readonly env: NodeJS.ProcessEnv
  readonly input: Readable & { readonly isTTY?: boolean }
  readonly output: Writable & { readonly isTTY?: boolean }
  readonly errors: Writable
  /** Aborted when the person stops the program. */
  readonly stop: AbortSignal
  readonly log?: Logger
}

async function openWindowAndWait(options: ReadonlyMap<string, string>, context: CliContext, setUp: SetUpOptions, log: Logger): Promise<void> {
  const { env, input, output, stop } = context
  if (!input.isTTY || !output.isTTY) {
    throw new Refusal({
      verdict: "REFUSED: converseal is opened by a person in a terminal.",
      cause: ["This is not an interactive terminal. An agent can't open or end a conversation."],
      wayOut: "run converseal in a terminal window of your own, on Windows in the Command Prompt. Agents use the tools of `converseal mcp`.",
    })
  }
  const places = findPlaces(env)
  const relay = findRelay({ relayOption: options.get("--relay"), env, configFile: places.configFile })
  const manifest = readManifest()
  await runProgram({
    relay,
    places,
    version: manifest.version,
    agentPrograms: new AgentPrograms(setUp),
    claude: { find: () => findClaude(env), folder: process.cwd(), server: makeServerEntry(setUp), env },
    startCommand: makeStartCommand(manifest, relay),
    log,
    print: (line) => void output.write(`${line}\n`),
    windowPort: WINDOW_PORT,
    openWindow: options.has("--no-open") ? () => undefined : (address) => openBrowser(address, env),
    onReady: (openAnother) => input.on("data", openAnother),
    stop,
  })
}

/** Say whether a conversation is possible or open. Agents and scripts may ask this too. */
async function printStatus(asJson: boolean, { env, output }: CliContext): Promise<void> {
  const door = readDoorFile(findPlaces(env).doorFile)
  const answer = door ? await callDoor(door, "GET /status").catch(() => undefined) : undefined
  const { conversation } = (answer ?? { conversation: "none" }) as { conversation: "none" | "open" | "interrupted" }
  if (asJson) {
    output.write(`${JSON.stringify({ running: answer !== undefined, conversation })}\n`)
    return
  }
  const inWords = {
    none: "converseal is running. No friend is connected.",
    open: "converseal is running, and a friend is connected.",
    interrupted: "converseal is running. The connection to the friend is broken at the moment.",
  }
  output.write(`${answer === undefined ? "converseal is not running." : inWords[conversation]}\n`)
}

async function runCommand({ command, options }: CommandLine, context: CliContext, log: Logger): Promise<number> {
  const { env, input, output, stop } = context
  const setUp = {
    env,
    print: (line: string) => void output.write(`${line}\n`),
    cliPath: fileURLToPath(new URL("./cli.js", import.meta.url)),
    packageName: readManifest().name,
  }
  switch (command) {
    case "open":
      await openWindowAndWait(options, context, setUp, log)
      return 0
    case "init":
      return setUpAgents(setUp)
    case "uninstall":
      return removeFromAgents(setUp)
    case "status":
      await printStatus(options.has("--json"), context)
      return 0
    case "doctor": {
      const relay = findRelay({ relayOption: options.get("--relay"), env, configFile: findPlaces(env).configFile })
      const checks = new StartChecks({ relay, agentPrograms: new AgentPrograms(setUp), findClaude: () => findClaude(env), env, onChange: () => undefined })
      return runDoctor({ checks, version: readManifest().version, relay, asJson: options.has("--json"), print: setUp.print, env })
    }
    case "mcp": {
      const { doorFile } = findPlaces(env)
      const tools = new AgentTools(() => readDoorFile(doorFile), env[AGENT_ID_VARIABLE])
      const rawAgentState = env[MCP_AGENT_STATE_ENV]
      if (typeof rawAgentState === "string" && rawAgentState.length > 0) {
        const restored = parseAgentToolsSnapshot(rawAgentState)
        if (restored !== undefined) tools.restore(restored)
      }
      const reload =
        input === process.stdin
          ? createMcpSelfReloadController({
              env,
              warn: (message) => log.warn(message, { event: "converseal.mcp.reload_failed" }),
            })
          : undefined
      await serveMcp({ input, output, tools, version: readManifest().version, log, stop, reload })
      return 0
    }
  }
}

/** Run a command line and return its exit code. */
export async function runCli(words: readonly string[], context: CliContext): Promise<number> {
  const first = words[0]
  if (first === "--version" || first === "-V") {
    if (words.length > 1) {
      const extra = words[1]!
      const refusal = new Refusal({
        verdict: `REFUSED: "${first}" takes no extra arguments (got "${extra}").`,
        cause: ["Known here: --version, -V."],
        wayOut: "run converseal --version with no extra arguments.",
      })
      context.errors.write(`${refusal.message}\n`)
      return WRONG_USAGE
    }
    context.output.write(`${readManifest().version}\n`)
    return 0
  }
  if (first === "help") {
    const topic = words[1]
    if (topic === undefined || topic === "--help" || topic === "-h") {
      context.output.write(USAGE)
      return 0
    }
    if (words.length > 2 || !(COMMANDS as readonly string[]).includes(topic)) {
      const bad = words.length > 2 ? words[2]! : topic
      context.errors.write(`${refuseWord("command", bad, COMMANDS).message}\n`)
      return WRONG_USAGE
    }
    context.output.write(COMMAND_USAGE[topic as (typeof COMMANDS)[number]])
    return 0
  }
  if (words.includes("--help") || words.includes("-h")) {
    if (first !== undefined && !first.startsWith("-")) {
      if (!(COMMANDS as readonly string[]).includes(first)) {
        context.errors.write(`${refuseWord("command", first, COMMANDS).message}\n`)
        return WRONG_USAGE
      }
      context.output.write(COMMAND_USAGE[first as (typeof COMMANDS)[number]])
      return 0
    }
    context.output.write(USAGE)
    return 0
  }
  if (words.includes("--version") || words.includes("-V")) {
    const refusal = new Refusal({
      verdict: 'REFUSED: "--version" must be passed alone.',
      cause: [`Received: converseal ${words.join(" ")}.`],
      wayOut: "run converseal --version with no extra arguments.",
    })
    context.errors.write(`${refusal.message}\n`)
    return WRONG_USAGE
  }
  let line: CommandLine
  try {
    line = readCommandLine(words)
  } catch (error) {
    context.errors.write(`${(error as Error).message}\n`)
    return WRONG_USAGE
  }
  using log = context.log ?? createLogger({ name: "converseal", console: false, env: context.env })
  try {
    return await runCommand(line, context, log)
  } catch (error) {
    if (!(error instanceof Refusal)) log.error(error as Error, { event: "converseal.command.failed", command: line.command })
    context.errors.write(`${(error as Error).message}\n`)
    return 1
  }
}
