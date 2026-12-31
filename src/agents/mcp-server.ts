import type { Readable, Writable } from "node:stream"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { AGENT_TOOLS, INSTRUCTIONS, type AgentTools } from "./agent-tools.js"
import { hashMcpTools, MCP_AGENT_STATE_ENV, type McpSelfReloadController } from "./mcp-self-reload.js"
import { runConcurrentStdioLoop } from "./mcp-stdio-loop.js"

/** The versions of the protocol this server speaks, the newest one first. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const

/** Error codes of JSON-RPC. */
const PARSE_ERROR = -32700
const METHOD_NOT_FOUND = -32601

type RequestId = string | number

interface McpRequest {
  readonly id?: RequestId
  readonly method?: string
  readonly params?: Readonly<Record<string, unknown>>
}

export interface McpServerOptions {
  readonly input: Readable
  readonly output: Writable
  readonly tools: AgentTools
  readonly version: string
  readonly log: Pick<Logger, "outcomeLine">
  /** Ends the server like the end of the input does. */
  readonly stop: AbortSignal
  /** Optional self-reload controller for in-place execve swaps when idle. */
  readonly reload?: McpSelfReloadController
}

/**
 * Serve the tools to one agent program, as lines of JSON over standard input and output.
 *
 * Calls run side by side: an agent that waits for a message can still send one. The end of the
 * input ends the server, and never the conversation. When `reload` is provided, the server
 * replaces itself in place via `process.execve` once idle and after flushing pending replies.
 */
export async function serveMcp({ input, output, tools, version, log, stop, reload }: McpServerOptions): Promise<void> {
  const running = new Map<RequestId, AbortController>()
  const reply = (message: object): void => void output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)

  if (reload !== undefined) {
    const toolsHash = hashMcpTools(AGENT_TOOLS)
    reload.setToolsHash(toolsHash)
    if (reload.alreadyInitialized && reload.previousToolsHash !== undefined && reload.previousToolsHash !== toolsHash) {
      reply({ method: "notifications/tools/list_changed" })
    }
  }

  let checkReload: () => void = () => undefined

  const callTool = async (id: RequestId, call: AbortController, params: McpRequest["params"] = {}): Promise<void> => {
    const tool = String(params.name)
    try {
      using line = log.outcomeLine("tool", ["tool"])
      line.set({ tool })
      const { text, isError } = await tools.call(tool, (params.arguments ?? {}) as Record<string, unknown>, call.signal)
      line.end(call.signal.aborted ? "cancelled" : isError ? "refused" : "answered")
      // Whoever cancels a call does not listen for its answer any more.
      if (!call.signal.aborted) {
        reply({ id, result: { content: [{ type: "text", text }], ...(isError ? { isError } : {}) } })
      }
    } finally {
      running.delete(id)
      checkReload()
    }
  }

  const answer = ({ id, method, params }: McpRequest): void => {
    if (method === "notifications/cancelled") running.get(params?.requestId as RequestId)?.abort()
    if (id === undefined) return
    switch (method) {
      case "initialize": {
        reload?.markInitialized()
        const { protocolVersion, clientInfo } = (params ?? {}) as { protocolVersion?: string; clientInfo?: { name?: string } }
        if (typeof clientInfo?.name === "string") tools.nameAgent(clientInfo.name)
        reply({
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.find((known) => known === protocolVersion) ?? PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: "converseal", version },
            instructions: INSTRUCTIONS,
          },
        })
        break
      }
      case "ping":
        reply({ id, result: {} })
        break
      case "tools/list":
        reply({ id, result: { tools: AGENT_TOOLS } })
        break
      case "tools/call": {
        const call = new AbortController()
        running.set(id, call)
        void callTool(id, call, params)
        break
      }
      default:
        reply({ id, error: { code: METHOD_NOT_FOUND, message: `The method "${method}" does not exist.` } })
    }
  }

  const { done, handle } = runConcurrentStdioLoop({
    input,
    output,
    stop,
    reload,
    isIdle: () => running.size === 0,
    extraReloadEnv: () => ({ [MCP_AGENT_STATE_ENV]: JSON.stringify(tools.snapshot()) }),
    onClose: () => {
      for (const call of running.values()) call.abort()
    },
    onLine: (rawLine) => {
      if (rawLine.trim().length === 0) return
      let request: McpRequest
      try {
        request = JSON.parse(rawLine) as McpRequest
      } catch {
        reply({ id: null, error: { code: PARSE_ERROR, message: "The line is not JSON." } })
        return
      }
      answer(request)
    },
  })
  checkReload = () => handle.checkReload()
  await done
}
