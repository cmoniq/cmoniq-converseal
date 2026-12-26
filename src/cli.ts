#!/usr/bin/env node
import { runCli } from "./run-cli.js"

const stop = new AbortController()
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => stop.abort())
// A closed terminal can't be written to any more. The cleaning up goes on without it.
process.stdout.on("error", () => stop.abort())

process.exitCode = await runCli(process.argv.slice(2), {
  env: process.env,
  input: process.stdin,
  output: process.stdout,
  errors: process.stderr,
  stop: stop.signal,
})
// The terminal would keep the program alive, waiting for the next key.
process.stdin.destroy()
// So would a connection that died with the Wi-Fi: Node waits for its goodbye, which never comes.
setTimeout(() => process.exit(), 1_000).unref()
