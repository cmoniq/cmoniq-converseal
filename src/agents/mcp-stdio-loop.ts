import type { Readable, Writable } from "node:stream"
import type { McpSelfReloadController } from "./mcp-self-reload.js"

/** Options for the lossless newline-delimited concurrent stdio loop. */
export interface ConcurrentStdioLoopOptions {
  readonly input: Readable
  readonly output: Writable
  readonly stop: AbortSignal
  readonly onLine: (line: string) => void
  readonly isIdle: () => boolean
  readonly onIdle?: () => void
  readonly onClose: () => void
  readonly reload?: McpSelfReloadController
  readonly extraReloadEnv?: () => Readonly<Record<string, string | undefined>>
}

/** Handle returned to trigger a reload check once an async call finishes. */
export interface ConcurrentStdioLoopHandle {
  checkReload(): void
}

/** Wait until all pending bytes written to a real Node writable stream have flushed. */
async function flushWritable(output: Writable): Promise<void> {
  const stream = output as Writable & { once?: (event: string, listener: () => void) => unknown }
  if (typeof stream.once !== "function") return
  await new Promise<void>((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    try {
      output.write("", finish)
    } catch {
      finish()
    }
  })
}

/**
 * Run a lossless newline-delimited JSON-RPC loop over stdio that keeps `input` flowing while
 * concurrent tool calls run, and permits `process.execve` only when idle with empty buffers.
 */
export function runConcurrentStdioLoop(options: ConcurrentStdioLoopOptions): {
  readonly done: Promise<void>
  readonly handle: ConcurrentStdioLoopHandle
} {
  const { input, output, stop, onLine, isIdle, onClose, reload, extraReloadEnv } = options
  const queue: string[] = []
  let remainder = ""
  let ended = false
  let draining = false
  let swapping = false
  let settled = false
  let drainScheduled = false

  const hasBufferedInput = (): boolean => {
    if (queue.length > 0 || remainder.length > 0) return true
    const readable = input as Readable & { readonly readableLength?: number }
    return typeof readable.readableLength === "number" && readable.readableLength > 0
  }

  const maybeSwap = async (): Promise<boolean> => {
    if (swapping || reload === undefined || ended || stop.aborted || !isIdle() || draining || hasBufferedInput()) {
      return false
    }
    if (!reload.hasNewBuild()) return false
    swapping = true
    input.pause()
    try {
      await flushWritable(output)
      if (ended || stop.aborted || !isIdle() || draining || hasBufferedInput()) {
        if (!ended && !stop.aborted) input.resume()
        return false
      }
      const swapped = reload.execReplace(extraReloadEnv?.())
      if (!swapped && !ended && !stop.aborted) input.resume()
      return swapped
    } finally {
      swapping = false
    }
  }

  const done = new Promise<void>((resolveDone, rejectDone) => {
    if (stop.aborted) {
      settled = true
      ended = true
      reload?.close()
      onClose()
      resolveDone()
      return
    }

    const cleanup = (): void => {
      input.off("data", onData)
      input.off("end", onEnd)
      input.off("error", onError)
      stop.removeEventListener("abort", onAbort)
      reload?.close()
      onClose()
    }

    const finish = (err?: unknown): void => {
      if (settled) return
      settled = true
      ended = true
      cleanup()
      if (err !== undefined) rejectDone(err)
      else resolveDone()
    }

    const scheduleDrain = (): void => {
      if (drainScheduled || draining || settled) return
      drainScheduled = true
      queueMicrotask(() => {
        drainScheduled = false
        void drain()
      })
    }

    const drain = async (): Promise<void> => {
      if (draining || settled) return
      draining = true
      try {
        while (queue.length > 0 && !settled) onLine(queue.shift()!)
        if (ended && remainder.length > 0 && !settled) {
          const trailing = remainder
          remainder = ""
          onLine(trailing)
        }
      } finally {
        draining = false
      }

      if (settled) return
      if (ended) {
        finish()
        return
      }
      if (queue.length > 0) {
        scheduleDrain()
        return
      }
      if (isIdle() && !hasBufferedInput()) {
        const swapped = await maybeSwap()
        if (swapped || settled) return
      }
      if (!ended && !settled) input.resume()
    }

    const onData = (chunk: string | Buffer): void => {
      if (settled || ended) return
      input.pause()
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8")
      const parts = (remainder + text).split("\n")
      remainder = parts.pop() ?? ""
      for (const part of parts) queue.push(part.endsWith("\r") ? part.slice(0, -1) : part)
      scheduleDrain()
    }

    const onEnd = (): void => {
      ended = true
      if (queue.length > 0 || remainder.length > 0) scheduleDrain()
      else if (!draining) finish()
    }

    const onError = (err: Error): void => finish(err)
    const onAbort = (): void => {
      input.pause()
      finish()
    }

    input.setEncoding("utf8")
    input.on("data", onData)
    input.on("end", onEnd)
    input.on("error", onError)
    stop.addEventListener("abort", onAbort, { once: true })
    reload?.startWatch(() => {
      if (ended || settled || stop.aborted || draining || !isIdle() || hasBufferedInput()) return
      void maybeSwap()
    })
    input.resume()
  })

  return {
    done,
    handle: {
      checkReload() {
        if (!ended && !settled && !stop.aborted && !draining && isIdle() && !hasBufferedInput()) {
          void maybeSwap()
        }
      },
    },
  }
}
