// Stands in for Claude Code: it takes the same words, starts the real tools and answers every message through them.
import { spawn } from "node:child_process"
import { appendFileSync } from "node:fs"
import { createInterface } from "node:readline"

const words = process.argv.slice(2)
const { FAKE_CLAUDE: mode = "", FAKE_CLAUDE_NOTES: notes } = process.env
if (words[0] === "auth") {
  console.log(JSON.stringify({ loggedIn: mode !== "logged-out" }))
  process.exit(mode === "logged-out" ? 1 : 0)
}
if (notes) appendFileSync(notes, `${JSON.stringify({ words, folder: process.cwd(), pid: process.pid })}\n`)
if (mode === "crash") process.exit(7)
const { command, args, env } = JSON.parse(words[words.indexOf("--mcp-config") + 1]).mcpServers.converseal
const tools = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] })
const answers = new Map()
createInterface({ input: tools.stdout }).on("line", (line) => {
  const { id, result } = JSON.parse(line)
  answers.get(id)?.(result)
})
let last = 0
const ask = (method, params) => new Promise((resolve) => {
  last += 1
  answers.set(last, resolve)
  tools.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: last, method, params })}\n`)
})
const ready = ask("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "1" } })
const input = createInterface({ input: process.stdin })
input.on("line", async (line) => {
  await ready
  const { entries } = JSON.parse(JSON.parse(line).message.content[0].text)
  if (mode === "error") return console.log(JSON.stringify({ type: "result", is_error: true, result: "You've hit your limit" }))
  await ask("tools/call", { name: "send_message", arguments: { text: entries.map(({ from, text, file }) => `${from}: ${text ?? file.name}`).join(" | ") } })
  console.log(JSON.stringify({ type: "result", is_error: false, result: "" }))
})
input.on("close", () => tools.stdin.end())
