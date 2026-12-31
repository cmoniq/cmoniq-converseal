import { spawn, type ChildProcess } from "node:child_process"
import { createInterface } from "node:readline"
import { prepareCommandInvocation } from "@cmoniq/cmoniq-config"
import { connectTo } from "@cmoniq/cmoniq-logging"
import type { ClaudeCommand } from "./claude-program.js"
import type { ClaudeStart } from "./claude-limits.js"

/** How long Claude Code may take to end by itself. */
const END_WITHIN_MS = 3_000

/** How one turn of Claude Code ended. */
export type Turn = { readonly ok: true } | { readonly ok: false; readonly cause: string }

/** A Claude Code without a window. It takes one message after the other and keeps nothing. */
export class ClaudeSession {
  private readonly child: ChildProcess
  private finishTurn?: (turn: Turn) => void
  private gone?: string
  /** Resolves when the program is gone, however that came about. */
  readonly ended: Promise<void>

  constructor([file, ...words]: ClaudeCommand, { args, env }: ClaudeStart, folder: string) {
    const prepared = prepareCommandInvocation(file, [...words, ...args], { env, cwd: folder })
    connectTo("agents", "cli")
    this.child = spawn(prepared.command, [...prepared.args], {
      cwd: folder,
      env,
      stdio: ["pipe", "pipe", "ignore"],
      windowsVerbatimArguments: prepared.windowsVerbatimArguments,
      windowsHide: true,
    })
    // Writing to a program that has just ended fails. Its end is reported below.
    this.child.stdin!.on("error", () => undefined)
    createInterface({ input: this.child.stdout! }).on("line", (line) => this.read(line))
    this.ended = new Promise((resolve) => {
      const end = (cause: string): void => {
        this.gone = cause
        this.finishTurn?.({ ok: false, cause })
        resolve()
      }
      this.child.once("error", (error) => end(`Claude Code could not be started: ${error.message}`))
      this.child.once("close", (code, signal) => end(`Claude Code stopped unexpectedly (${code === null ? signal : `exit code ${code}`}).`))
    })
  }

  /** Why the program is gone, once it is. */
  get goneBecause(): string | undefined {
    return this.gone
  }

  /** Hand a message over and wait until Claude Code is done with it. */
  tell(text: string): Promise<Turn> {
    if (this.gone !== undefined) return Promise.resolve({ ok: false, cause: this.gone })
    return new Promise((resolve) => {
      this.finishTurn = resolve
      this.child.stdin!.write(`${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text }] } })}\n`)
    })
  }

  async end(): Promise<void> {
    if (this.gone === undefined) {
      this.child.kill()
      const force = setTimeout(() => this.child.kill("SIGKILL"), END_WITHIN_MS)
      await this.ended
      clearTimeout(force)
    }
  }

  /** Every line is an event. Only the end of a turn matters here: what Claude Code says goes through its tools. */
  private read(line: string): void {
    let event: { type?: unknown; is_error?: unknown; result?: unknown }
    try {
      event = JSON.parse(line) as typeof event
    } catch {
      return
    }
    if (event.type !== "result") return
    this.finishTurn?.(event.is_error === true ? { ok: false, cause: `Claude Code says: ${String(event.result ?? "something went wrong")}` } : { ok: true })
    this.finishTurn = undefined
  }
}
