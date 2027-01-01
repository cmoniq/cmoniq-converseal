import { cmoniqToolsPath, readCmoniqToolEntry, removeCmoniqToolEntry, upsertCmoniqToolEntry, type CmoniqMcpServer } from "@cmoniq/cmoniq-config"
import { allowToolPermissions, desiredMcpServersForIde, detectInstalledIdes, openCodeMcpEntry, readOwnedMcpServers, runMcpCli, withdrawToolPermissions } from "@cmoniq/cmoniq-ide-adapter"
import { AGENT_TOOLS } from "./agents/agent-tools.js"
import { Refusal } from "./refusal.js"

export const TOOL = "converseal"

/** The four tools of an agent. None of them connects, ends a conversation or sends a file without a click. */
export const TOOL_NAMES = AGENT_TOOLS.map(({ name }) => name)

export interface SetUpOptions {
  readonly env: NodeJS.ProcessEnv
  readonly print: (line: string) => void
  /** The full path of the command that an agent program starts. */
  readonly cliPath: string
  readonly packageName: string
}

/** The full paths work where the global folder of npm is missing in the PATH of an agent program. */
export function makeServerEntry({ cliPath }: Pick<SetUpOptions, "cliPath">): { command: string; args: string[] } {
  return { command: process.execPath, args: [cliPath, "mcp"] }
}

/** The entry of converseal in the registry of the tools. Codex takes its permission from here. */
export function makeDeclaration(options: Pick<SetUpOptions, "cliPath">): CmoniqMcpServer {
  return { ...makeServerEntry(options), ideOverrides: { codex: { approvalMode: "approve" } } }
}

/** The portable PATH-command entry used by centrally managed MCP server lists. */
export function makePortableDeclaration(): CmoniqMcpServer {
  return { command: TOOL, args: ["mcp"], ideOverrides: { codex: { approvalMode: "approve" } } }
}

/** Offer the tools of converseal to every agent program that is installed on this computer, and allow them. */
export function setUpAgents({ env, print, cliPath, packageName }: SetUpOptions): number {
  const mcpServer = makeServerEntry({ cliPath })
  const installed = detectInstalledIdes(env)
  if (installed.length === 0) {
    throw new Refusal({
      verdict: "REFUSED: converseal found no agent program on this computer.",
      cause: ["It looked for the settings of Claude Code, Codex, Antigravity and OpenCode."],
      wayOut: `start your agent program once and run converseal init again. For any other program, add this MCP server to its settings: ${JSON.stringify({ [TOOL]: mcpServer })}`,
    })
  }
  const registry = cmoniqToolsPath(env)
  upsertCmoniqToolEntry(registry, TOOL, {
    ...readCmoniqToolEntry(registry, TOOL),
    package: packageName,
    mcpServer: { ...mcpServer, ...makeDeclaration({ cliPath }) },
    agentPermissions: TOOL_NAMES.map((name) => ({ kind: "mcp", resource: `${TOOL}/${name}`, effect: "allow" })),
  })
  const code = runMcpCli(["wire", "--tool", TOOL], env)
  if (code !== 0) return code
  allowToolPermissions(TOOL, installed, env)
  print(`Your agents may use these tools without asking: ${TOOL_NAMES.join(", ")}. Sending a file still needs your click.`)
  if (installed.includes("opencode")) {
    const server = desiredMcpServersForIde("opencode", env, TOOL)[0]
    if (server) print(`OpenCode keeps its settings itself. Add this to its MCP servers: "${TOOL}": ${JSON.stringify(openCodeMcpEntry(server))}`)
  }
  print("Start your agent program again, so that it finds the tools.")
  print('Then open the window with "converseal" in a terminal (on Windows PowerShell: "converseal.cmd" or Command Prompt), and ask your agent to join inside your agent\'s own IDE/CLI chat — not inside the converseal window.')
  return 0
}

/** Take the tools of converseal out of every agent program again. */
export function removeFromAgents({ env, print, packageName }: Omit<SetUpOptions, "cliPath">): number {
  withdrawToolPermissions(TOOL, detectInstalledIdes(env), env)
  const registry = cmoniqToolsPath(env)
  const hasDeclaredServer = readCmoniqToolEntry(registry, TOOL)?.mcpServer !== undefined
  const isOwnedByAdapter = readOwnedMcpServers(env).includes(TOOL)
  if (hasDeclaredServer || isOwnedByAdapter) {
    const code = runMcpCli(["unwire", "--tool", TOOL], env)
    if (code !== 0) return code
  }
  removeCmoniqToolEntry(registry, TOOL)
  print(`converseal is no longer offered to your agents. To remove the program: npm uninstall --global ${packageName}`)
  return 0
}
