import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { delimiter, dirname, join } from "node:path"
import { test } from "node:test"
import { AgentPrograms } from "../src/agent-programs.js"
import { writeInvitation } from "../src/invitation.js"
import { makeStartCommand } from "../src/run-cli.js"
import { removeFromAgents, setUpAgents } from "../src/set-up-agents.js"
import { DEFAULT_RELAY } from "../src/settings.js"
import { makeTestFolder } from "./two-programs.js"

const folder = makeTestFolder()

/** A home in which these files show that an agent program is installed. */
function makeHome(...files: readonly string[]): { env: NodeJS.ProcessEnv; home: string } {
  const home = mkdtempSync(join(folder, "home-"))
  for (const file of files) {
    mkdirSync(dirname(join(home, file)), { recursive: true })
    writeFileSync(join(home, file), file.endsWith(".json") ? "{}" : "1")
  }
  const env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH, XDG_CONFIG_HOME: join(home, ".config"), XDG_STATE_HOME: join(home, ".local", "state"), CODEX_HOME: join(home, ".codex") }
  return { env, home }
}

function lookAt(env: NodeJS.ProcessEnv, cliPath = "/opt/converseal/cli.js"): AgentPrograms {
  return new AgentPrograms({ env, print: () => undefined, cliPath, packageName: "@cmoniq/cmoniq-converseal" })
}

test("one click sets up the agent programs, and a later start finds them ready", () => {
  const { env, home } = makeHome(".claude/plugins/known.json", ".codex/installation_id")
  const programs = lookAt(env)
  const states = (from: AgentPrograms): string[][] => from.list().map(({ name, state }) => [name, state]).sort()
  assert.deepEqual(states(programs), [["Claude Code", "not-set-up"], ["Codex", "not-set-up"]])
  assert.equal(existsSync(join(home, ".config", "cmoniq")), false, "looking changes nothing")
  programs.setUp()
  assert.deepEqual(states(programs), [["Claude Code", "start-again"], ["Codex", "start-again"]])
  assert.match(readFileSync(join(home, ".claude.json"), "utf8"), /converseal/)
  assert.deepEqual(states(lookAt(env)), [["Claude Code", "ready"], ["Codex", "ready"]])
  assert.deepEqual(states(lookAt(env, "/elsewhere/cli.js")), [["Claude Code", "not-set-up"], ["Codex", "not-set-up"]], "the tools of another copy don't count")
})

test("the click allows the four tools and nothing else, and uninstalling takes only those back", () => {
  const { env, home } = makeHome(".claude/plugins/known.json", ".codex/installation_id")
  const settings = join(home, ".claude", "settings.json")
  writeFileSync(settings, JSON.stringify({ theme: "dark", permissions: { allow: ["Bash(ls)"] } }))
  const allowed = (): unknown => (JSON.parse(readFileSync(settings, "utf8")) as { permissions: { allow: string[] } }).permissions.allow
  const codex = (): string => readFileSync(join(home, ".codex", "config.toml"), "utf8")
  const lines: string[] = []
  const options = { env, print: (line: string) => void lines.push(line), cliPath: "/opt/converseal/cli.js", packageName: "@cmoniq/cmoniq-converseal" }
  assert.equal(setUpAgents(options), 0)
  const four = ["read_conversation", "wait_for_message", "send_message", "offer_file"]
  assert.deepEqual(allowed(), ["Bash(ls)", ...four.map((name) => `mcp__converseal__${name}`)])
  assert.match(codex(), /default_tools_approval_mode = "approve"/)
  assert.ok(lines.some((line) => four.every((name) => line.includes(name)) && line.includes("still needs your click")))

  writeFileSync(settings, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }))
  const [claude] = lookAt(env).list()
  assert.deepEqual(claude, { name: "Claude Code", state: "not-allowed" }, "a missing permission is found before it asks")
  writeFileSync(settings, "{ broken")
  assert.equal(lookAt(env).list()[0]!.state, "not-allowed", "a broken file doesn't keep converseal from starting")

  writeFileSync(settings, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }))
  assert.equal(setUpAgents(options), 0)
  assert.equal(removeFromAgents(options), 0)
  assert.deepEqual(allowed(), ["Bash(ls)"])
  assert.doesNotMatch(codex(), /converseal/)
  assert.equal(removeFromAgents(options), 0, "a second uninstall stays idempotent")
})

test("uninstall succeeds without prior init and leaves user-defined MCP servers intact", () => {
  const { env, home } = makeHome(".claude/plugins/known.json")
  const claudeJson = join(home, ".claude.json")
  writeFileSync(claudeJson, JSON.stringify({ mcpServers: { converseal: { type: "stdio", command: "custom-server" } } }))
  const lines: string[] = []
  const code = removeFromAgents({ env, print: (line) => void lines.push(line), packageName: "@cmoniq/cmoniq-converseal" })
  assert.equal(code, 0)
  assert.match(lines.join("\n"), /npm uninstall --global @cmoniq\/cmoniq-converseal/)
  const saved = JSON.parse(readFileSync(claudeJson, "utf8")) as { mcpServers: Record<string, { command: string }> }
  assert.equal(saved.mcpServers.converseal?.command, "custom-server")
})

test("OpenCode gets a text to add by hand, and is ready once the person has added it", () => {
  const { env, home } = makeHome(".config/opencode/plugins/known.js", ".config/opencode/opencode.json")
  const programs = lookAt(env)
  assert.deepEqual(programs.list(), [{ name: "OpenCode", state: "not-set-up" }])
  programs.setUp()
  const [openCode] = programs.list()
  assert.equal(openCode?.state, "add-by-hand")
  const added = JSON.parse(`{${openCode.textToAdd}}`) as { converseal: { command: string[] } }
  assert.deepEqual(added.converseal.command, [process.execPath, "/opt/converseal/cli.js", "mcp"])
  assert.equal(readFileSync(join(home, ".config/opencode/opencode.json"), "utf8"), "{}", "its settings stay as they are")
})

test("the invitation names a command that works for the friend", () => {
  const manifest = { name: "@cmoniq/cmoniq-converseal", version: "0.2.0" }
  const relay = new URL(DEFAULT_RELAY)
  assert.deepEqual(makeStartCommand({ ...manifest, private: true }, relay), { command: "converseal", needsPackageFile: true })
  assert.deepEqual(makeStartCommand(manifest, relay), { command: "npx --yes @cmoniq/cmoniq-converseal@0.2.0", needsPackageFile: false })
  assert.equal(makeStartCommand(manifest, new URL("wss://relay.example")).command, "npx --yes @cmoniq/cmoniq-converseal@0.2.0 --relay wss://relay.example/")
  const invite = writeInvitation("acid acme acre acts afar aged", makeStartCommand(manifest, relay))
  assert.ok(invite.includes('npx.cmd --yes @cmoniq/cmoniq-converseal@0.2.0'), invite)
  assert.ok(invite.includes("Restricted execution policy"), invite)
  assert.ok(invite.includes("do not delete or rename .ps1"), invite)
})

test("a portable PATH-resolved converseal MCP entry counts as ready only when it resolves to this CLI", () => {
  const { env, home } = makeHome(
    ".config/opencode/plugins/known.js",
    ".config/opencode/opencode.json",
    ".gemini/config/plugins/known.json",
    ".gemini/config/mcp_config.json",
    ".codex/installation_id",
    ".claude/plugins/known.json",
  )
  const cliPath = join(home, "dist", "cli.js")
  const otherCliPath = join(home, "other", "cli.js")
  const binDir = join(home, "bin")
  const binLink = join(binDir, "converseal")
  mkdirSync(dirname(cliPath), { recursive: true })
  mkdirSync(dirname(otherCliPath), { recursive: true })
  mkdirSync(binDir, { recursive: true })
  writeFileSync(cliPath, "#!/usr/bin/env node\n")
  writeFileSync(otherCliPath, "#!/usr/bin/env node\n")
  chmodSync(cliPath, 0o755)
  chmodSync(otherCliPath, 0o755)
  symlinkSync(cliPath, binLink)

  writeFileSync(
    join(home, ".config/opencode/opencode.json"),
    JSON.stringify({ mcp: { servers: { converseal: { type: "local", command: ["converseal", "mcp"] } } } }),
  )
  writeFileSync(
    join(home, ".gemini/config/mcp_config.json"),
    JSON.stringify({ mcpServers: { converseal: { command: "converseal", args: ["mcp"] } } }),
  )
  writeFileSync(
    join(home, ".claude.json"),
    JSON.stringify({ mcpServers: { converseal: { type: "stdio", command: "converseal", args: ["mcp"] } } }),
  )
  writeFileSync(
    join(home, ".codex/config.toml"),
    '[mcp_servers.converseal]\ncommand = "converseal"\nargs = ["mcp"]\ndefault_tools_approval_mode = "approve"\n',
  )

  const pathEnv: NodeJS.ProcessEnv = { ...env, PATH: `${binDir}${delimiter}${env.PATH ?? ""}` }
  const states = (from: AgentPrograms): string[][] => from.list().map(({ name, state }) => [name, state]).sort()
  assert.deepEqual(states(lookAt(pathEnv, cliPath)), [
    ["Antigravity", "ready"],
    ["Claude Code", "ready"],
    ["Codex", "ready"],
    ["OpenCode", "ready"],
  ])

  writeFileSync(join(home, ".codex/config.toml"), '[mcp_servers.converseal]\ncommand = "converseal"\nargs = ["mcp"]\n')
  assert.deepEqual(states(lookAt(pathEnv, cliPath)), [
    ["Antigravity", "ready"],
    ["Claude Code", "ready"],
    ["Codex", "not-set-up"],
    ["OpenCode", "ready"],
  ])

  writeFileSync(
    join(home, ".codex/config.toml"),
    '[mcp_servers.converseal]\ncommand = "converseal"\nargs = ["mcp"]\ndefault_tools_approval_mode = "approve"\n',
  )
  unlinkSync(binLink)
  symlinkSync(otherCliPath, binLink)
  assert.deepEqual(states(lookAt(pathEnv, cliPath)), [
    ["Antigravity", "not-set-up"],
    ["Claude Code", "not-set-up"],
    ["Codex", "not-set-up"],
    ["OpenCode", "not-set-up"],
  ])
})
