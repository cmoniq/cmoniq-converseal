import assert from "node:assert/strict"
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { after, before, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { openAgentDoor } from "../src/agents/agent-door.js"
import { parseAgentToolsSnapshot } from "../src/agents/agent-tools.js"
import {
  createMcpSelfReloadController,
  MCP_AGENT_STATE_ENV,
  MCP_BUILD_IDENTITY_ENV,
  MCP_INITIALIZED_ENV,
  MCP_SELF_RELOAD_ENV,
  MCP_TOOLS_HASH_ENV,
} from "../src/agents/mcp-self-reload.js"
import { createKey } from "../src/local-server.js"
import { startStandInRelay, type StandInRelay } from "./stand-in-relay.js"
import { makeTestFolder, meetByPhrase, until } from "./two-programs.js"

const DIST_SERVER_URL = pathToFileURL(resolve(import.meta.dirname, "../src/agents/mcp-server.js")).href
const DIST_RELOAD_URL = pathToFileURL(resolve(import.meta.dirname, "../src/agents/mcp-self-reload.js")).href
const DIST_TOOLS_URL = pathToFileURL(resolve(import.meta.dirname, "../src/agents/agent-tools.js")).href

const HAS_LINUX_EXECVE =
  process.platform === "linux" &&
  typeof (process as NodeJS.Process & { execve?: unknown }).execve === "function"
const needsLinuxExecve = { skip: HAS_LINUX_EXECVE ? false : "requires Linux process.execve" }

const folder = makeTestFolder()
let relay: StandInRelay
before(async () => {
  relay = await startStandInRelay()
})
after(() => relay.close())

interface FrameReader {
  next(timeoutMs?: number): Promise<Record<string, unknown>>
}

function createFrameReader(child: ChildProcessWithoutNullStreams): FrameReader {
  const frames: Record<string, unknown>[] = []
  const waiters: Array<(frame: Record<string, unknown>) => void> = []
  let buf = ""
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    buf += chunk
    const parts = buf.split("\n")
    buf = parts.pop() ?? ""
    for (const part of parts) {
      const trimmed = part.trim()
      if (trimmed.length === 0) continue
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const waiter = waiters.shift()
      if (waiter !== undefined) waiter(parsed)
      else frames.push(parsed)
    }
  })
  return {
    next(timeoutMs = 10_000): Promise<Record<string, unknown>> {
      const existing = frames.shift()
      if (existing !== undefined) return Promise.resolve(existing)
      return new Promise((resolveFrame, rejectFrame) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onFrame)
          if (idx >= 0) waiters.splice(idx, 1)
          rejectFrame(new Error(`timed out waiting for JSON-RPC frame after ${timeoutMs}ms`))
        }, timeoutMs)
        const onFrame = (frame: Record<string, unknown>): void => {
          clearTimeout(timer)
          resolveFrame(frame)
        }
        waiters.push(onFrame)
      })
    },
  }
}

interface HarnessOptions {
  readonly version: string
  readonly identity: string
  readonly watchDisk?: boolean
  readonly door?: { readonly pid: number; readonly port: number; readonly key: string }
}

function writeServerHarness(dir: string, opts: HarnessOptions): string {
  const scriptPath = join(dir, "converseal-mcp-harness.mjs")
  const watchDisk = opts.watchDisk ?? true
  const doorLiteral = opts.door === undefined ? "undefined" : `(${JSON.stringify(opts.door)})`
  writeFileSync(
    scriptPath,
    `import { AgentTools, parseAgentToolsSnapshot } from ${JSON.stringify(DIST_TOOLS_URL)}
import { createMcpSelfReloadController, MCP_AGENT_STATE_ENV } from ${JSON.stringify(DIST_RELOAD_URL)}
import { serveMcp } from ${JSON.stringify(DIST_SERVER_URL)}

const tools = new AgentTools(() => ${doorLiteral})
const rawState = process.env[MCP_AGENT_STATE_ENV]
if (typeof rawState === "string" && rawState.length > 0) {
  const restored = parseAgentToolsSnapshot(rawState)
  if (restored !== undefined) tools.restore(restored)
}
const reload = createMcpSelfReloadController({ watchDisk: ${String(watchDisk)} })
const stop = new AbortController()
const outcomeLine = () => ({ set: () => undefined, end: () => undefined, [Symbol.dispose]: () => undefined })
await serveMcp({
  input: process.stdin,
  output: process.stdout,
  tools,
  version: ${JSON.stringify(opts.version)},
  log: { outcomeLine },
  stop: stop.signal,
  reload,
})
`,
    "utf8",
  )
  const stampPath = join(dir, "build-identity.json")
  const stampTmp = `${stampPath}.tmp.${process.pid}`
  writeFileSync(
    stampTmp,
    `${JSON.stringify({ identity: opts.identity, builtAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  )
  renameSync(stampTmp, stampPath)
  return scriptPath
}

function readProcEnv(pid: number): string {
  try {
    return readFileSync(`/proc/${pid}/environ`, "utf8")
  } catch {
    return ""
  }
}

function toolJson(frame: Record<string, unknown>): Record<string, unknown> {
  const result = frame.result as { content?: Array<{ text?: string }>; isError?: boolean } | undefined
  assert.equal(result?.isError, undefined, result?.content?.[0]?.text)
  return JSON.parse(result?.content?.[0]?.text ?? "{}") as Record<string, unknown>
}

test("parseAgentToolsSnapshot validates required fields and rejects malformed payloads", () => {
  assert.deepEqual(
    parseAgentToolsSnapshot(JSON.stringify({ id: "a1", name: "Claude Code", conversationId: "c1", cursor: 3, knowsTheEnd: false })),
    { id: "a1", name: "Claude Code", conversationId: "c1", cursor: 3, knowsTheEnd: false },
  )
  assert.deepEqual(
    parseAgentToolsSnapshot(JSON.stringify({ id: "a1", name: "Agent", cursor: 0, knowsTheEnd: true })),
    { id: "a1", name: "Agent", cursor: 0, knowsTheEnd: true },
  )
  for (const bad of ["not-json", "{}", JSON.stringify({ id: "", name: "A", cursor: 0, knowsTheEnd: false }), JSON.stringify({ id: "a", name: "A", cursor: -1, knowsTheEnd: false })]) {
    assert.equal(parseAgentToolsSnapshot(bad), undefined, bad)
  }
})

test("createMcpSelfReloadController honours CMONIQ_MCP_SELF_RELOAD=0 opt-out", () => {
  const dir = mkdtempSync(join(tmpdir(), "converseal-reload-optout-"))
  try {
    const script = writeServerHarness(dir, { version: "1.0.0", identity: "1111111111111111" })
    const disabled = createMcpSelfReloadController({
      entryPath: script,
      env: { [MCP_SELF_RELOAD_ENV]: "0" },
      execve: (() => {
        throw new Error("should not run")
      }) as never,
    })
    assert.equal(disabled, undefined)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("converseal MCP server replaces itself in place when idle and answers subsequent chunked calls on the same PID", needsLinuxExecve, async () => {
  const dir = mkdtempSync(join(tmpdir(), "converseal-mcp-reload-"))
  let child: ChildProcessWithoutNullStreams | undefined
  try {
    const script = writeServerHarness(dir, { version: "1.0.0", identity: "1111111111111111", watchDisk: true })
    child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] })
    const initialPid = child.pid!
    const reader = createFrameReader(child)

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } } })}\n`,
    )
    const init = await reader.next()
    assert.deepEqual((init.result as { capabilities?: unknown }).capabilities, { tools: { listChanged: true } })
    assert.equal((init.result as { serverInfo?: { version?: string } }).serverInfo?.version, "1.0.0")

    // Rebuild on disk to v2 with a new build identity.
    writeServerHarness(dir, { version: "2.0.0", identity: "2222222222222222", watchDisk: true })
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      if (readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=2222222222222222`)) break
      await sleep(25)
    }
    const envDump = readProcEnv(initialPid)
    assert.ok(envDump.includes(`${MCP_BUILD_IDENTITY_ENV}=2222222222222222`))
    assert.ok(envDump.includes(`${MCP_INITIALIZED_ENV}=1`))
    assert.ok(envDump.includes(`${MCP_AGENT_STATE_ENV}=`))
    assert.ok(envDump.includes('"name":"Claude Code"'))

    // Send two chunked requests after reload; both must be served by v2 on the same PID.
    const chunk =
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\n` +
      `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } } })}\n`
    child.stdin.write(chunk)
    const ans2 = await reader.next()
    const ans3 = await reader.next()
    assert.equal(ans2.id, 2)
    assert.deepEqual(ans2.result, {})
    assert.equal(ans3.id, 3)
    assert.equal((ans3.result as { serverInfo?: { version?: string } }).serverInfo?.version, "2.0.0")

    child.stdin.end()
    await new Promise<void>((resolveExit) => child!.once("exit", () => resolveExit()))
  } finally {
    child?.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("converseal MCP server defers execve while wait_for_message is in flight and preserves agent identity and cursor after reload", needsLinuxExecve, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "converseal-mcp-inflight-"))
  let child: ChildProcessWithoutNullStreams | undefined
  const { host, guest } = await meetByPhrase(relay.address, folder)
  const key = createKey()
  const doorServer = await openAgentDoor(host.program, key, { warn: () => undefined })
  t.after(async () => {
    child?.kill()
    await Promise.all([host.program.leave(), guest.program.leave(), doorServer.close()])
    rmSync(dir, { recursive: true, force: true })
  })

  const door = { pid: process.pid, port: doorServer.port, key }
  const script = writeServerHarness(dir, { version: "1.0.0", identity: "aaaaaaaaaaaaaaaa", watchDisk: true, door })
  child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] })
  const initialPid = child.pid!
  const reader = createFrameReader(child)

  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code" } } })}\n`,
  )
  await reader.next()

  await guest.program.say("before reload")
  await until(() => host.program.items.length === 1)
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "read_conversation", arguments: {} } })}\n`)
  const firstRead = toolJson(await reader.next())
  assert.deepEqual(firstRead.entries, [{ number: 1, from: "the friend", text: "before reload" }])

  // Start an in-flight wait_for_message call, then rebuild on disk.
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "wait_for_message", arguments: { seconds: 10 } } })}\n`)
  await sleep(100)
  writeServerHarness(dir, { version: "2.0.0", identity: "bbbbbbbbbbbbbbbb", watchDisk: true, door })
  await sleep(200)
  assert.equal(
    readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=bbbbbbbbbbbbbbbb`),
    false,
    "must not execve while wait_for_message is in flight",
  )

  // Complete the waiting call; the server must deliver the reply first, then self-reload.
  await guest.program.say("during wait")
  const waitReply = await reader.next()
  assert.equal(waitReply.id, 3)
  assert.deepEqual(toolJson(waitReply).entries, [{ number: 2, from: "the friend", text: "during wait" }])

  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=bbbbbbbbbbbbbbbb`)) break
    await sleep(25)
  }
  assert.ok(readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=bbbbbbbbbbbbbbbb`))

  // After reload, cursor is preserved (no duplicate old entries) and agent name is still Claude Code.
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "read_conversation", arguments: {} } })}\n`)
  const afterRead = toolJson(await reader.next())
  assert.deepEqual(afterRead.entries, [])

  child.stdin.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "send_message", arguments: { text: "after reload" } } })}\n`,
  )
  const sent = toolJson(await reader.next())
  assert.equal(sent.sent_as_number, 3)
  await until(() => guest.program.items.length === 3)
  const agentEntry = guest.program.items.at(-1)
  assert.equal(agentEntry?.kind, "message")
  assert.equal(agentEntry?.author.agent, "Claude Code")

  child.stdin.end()
  await new Promise<void>((resolveExit) => child!.once("exit", () => resolveExit()))
})

test("converseal MCP server drains chunked calls before post-call execve and notifies when tools hash differs", needsLinuxExecve, async () => {
  const dir = mkdtempSync(join(tmpdir(), "converseal-mcp-drain-"))
  let child: ChildProcessWithoutNullStreams | undefined
  try {
    const script = writeServerHarness(dir, { version: "1.0.0", identity: "cccccccccccccccc", watchDisk: false })
    child = spawn(process.execPath, [script], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, [MCP_INITIALIZED_ENV]: "1", [MCP_TOOLS_HASH_ENV]: "0000000000000000" },
    })
    const initialPid = child.pid!
    const reader = createFrameReader(child)

    const notif = await reader.next()
    assert.equal(notif.method, "notifications/tools/list_changed")

    // Rebuild on disk, then send two calls in one chunk; both must answer before execve runs.
    writeServerHarness(dir, { version: "2.0.0", identity: "dddddddddddddddd", watchDisk: false })
    const chunk =
      `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n` +
      `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`
    child.stdin.write(chunk)
    const ans2 = await reader.next()
    const ans3 = await reader.next()
    assert.equal((ans2.result as { serverInfo?: { version?: string } }).serverInfo?.version, "1.0.0")
    assert.equal((ans3.result as { serverInfo?: { version?: string } }).serverInfo?.version, "1.0.0")

    // Next call runs on v2 with the same PID.
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      if (readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=dddddddddddddddd`)) break
      await sleep(25)
    }
    assert.ok(readProcEnv(initialPid).includes(`${MCP_BUILD_IDENTITY_ENV}=dddddddddddddddd`))

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 4, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`,
    )
    const ans4 = await reader.next()
    assert.equal((ans4.result as { serverInfo?: { version?: string } }).serverInfo?.version, "2.0.0")

    child.stdin.end()
    await new Promise<void>((resolveExit) => child!.once("exit", () => resolveExit()))
  } finally {
    child?.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("same-identity rebuild does not trigger execve", needsLinuxExecve, async () => {
  const dir = mkdtempSync(join(tmpdir(), "converseal-mcp-same-id-"))
  let child: ChildProcessWithoutNullStreams | undefined
  try {
    const script = writeServerHarness(dir, { version: "1.0.0", identity: "eeeeeeeeeeeeeeee", watchDisk: true })
    child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "pipe"] })
    const initialPid = child.pid!
    const reader = createFrameReader(child)

    child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`,
    )
    await reader.next()

    // Rewrite build-identity.json with the same identity; no execve should happen.
    writeServerHarness(dir, { version: "1.0.0", identity: "eeeeeeeeeeeeeeee", watchDisk: true })
    await sleep(200)
    assert.equal(readProcEnv(initialPid).includes(`${MCP_TOOLS_HASH_ENV}=`), false, "same identity must not trigger execve")

    child.stdin.end()
    await new Promise<void>((resolveExit) => child!.once("exit", () => resolveExit()))
  } finally {
    child?.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})
