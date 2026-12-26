import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import type { Logger } from "@cmoniq/cmoniq-logging"
import { AGENT_TOOLS, INSTRUCTIONS, type AgentTools } from "./agent-tools.js"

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
}

/**
 * Serve the tools to one agent program, as lines of JSON over standard input and output.
 *
 * Calls run side by side: an agent that waits for a message can still send one. The end of the
 * input ends the server, and never the conversation.
 */
export async function serveMcp({ input, output, tools, version, log, stop }: McpServerOptions): Promise<void> {
  const running = new Map<RequestId, AbortController>()
  const reply = (message: object): void => void output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)

  const callTool = async (id: RequestId, params: McpRequest["params"] = {}): Promise<void> => {
    const tool = String(params.name)
    const call = new AbortController()
    running.set(id, call)
    using line = log.outcomeLine("tool", ["tool"])
    line.set({ tool })
    const { text, isError } = await tools.call(tool, (params.arguments ?? {}) as Record<string, unknown>, call.signal)
    running.delete(id)
    line.end(call.signal.aborted ? "cancelled" : isError ? "refused" : "answered")
    // Whoever cancels a call does not listen for its answer any more.
    if (!call.signal.aborted) reply({ id, result: { content: [{ type: "text", text }], ...(isError ? { isError } : {}) } })
  }

  const answer = ({ id, method, params }: McpRequest): void => {
    if (method === "notifications/cancelled") running.get(params?.requestId as RequestId)?.abort()
    if (id === undefined) return
    switch (method) {
      case "initialize": {
        const { protocolVersion, clientInfo } = (params ?? {}) as { protocolVersion?: string; clientInfo?: { name?: string } }
        if (typeof clientInfo?.name === "string") tools.nameAgent(clientInfo.name)
        reply({
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.find((known) => known === protocolVersion) ?? PROTOCOL_VERSIONS[0],
            capabilities: { tools: {} },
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
      case "tools/call":
        void callTool(id, params)
        break
      default:
        reply({ id, error: { code: METHOD_NOT_FOUND, message: `The method "${method}" does not exist.` } })
    }
  }

  for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY, signal: stop })) {
    if (line.trim().length === 0) continue
    let request: McpRequest
    try {
      request = JSON.parse(line) as McpRequest
    } catch {
      reply({ id: null, error: { code: PARSE_ERROR, message: "The line is not JSON." } })
      continue
    }
    answer(request)
  }
  for (const call of running.values()) call.abort()
}
