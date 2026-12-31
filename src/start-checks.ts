import type { AgentPrograms } from "./agent-programs.js"
import { askForLogin, type ClaudeCommand } from "./companion/claude-program.js"
import type { StartCheck } from "./window/window-protocol.js"

const RELAY_ANSWERS_WITHIN_MS = 8_000

export interface StartCheckOptions {
  readonly relay: URL
  readonly agentPrograms: Pick<AgentPrograms, "list" | "lookAgain">
  readonly findClaude: () => ClaudeCommand | undefined
  readonly env: NodeJS.ProcessEnv
  readonly onChange: () => void
}

/** Looks before a conversation for what would fail in it, and says what to do. */
export class StartChecks {
  private relay: StartCheck = { name: "relay", state: "checking" }
  private claude: StartCheck = { name: "claude", state: "checking" }
  private latest = 0

  constructor(private readonly options: StartCheckOptions) {}

  list(): readonly StartCheck[] {
    return [this.relay, this.checkPermissions(), this.claude]
  }

  /** Look again. The answers come in as they are found. */
  async run(): Promise<void> {
    this.latest += 1
    const run = this.latest
    const take = (check: StartCheck): void => {
      if (run !== this.latest) return
      if (check.name === "relay") this.relay = check
      else this.claude = check
      this.options.onChange()
    }
    this.options.agentPrograms.lookAgain()
    take({ name: "relay", state: "checking" })
    take({ name: "claude", state: "checking" })
    await Promise.all([this.checkRelay().then(take), this.checkClaude().then(take)])
  }

  /** Any answer will do: it shows that the way to the relay is free. */
  private async checkRelay(): Promise<StartCheck> {
    const address = new URL(this.options.relay)
    address.protocol = address.protocol === "wss:" ? "https:" : "http:"
    try {
      // connection: outside — the relay
      await (await fetch(address, { signal: AbortSignal.timeout(RELAY_ANSWERS_WITHIN_MS), redirect: "manual" })).body?.cancel()
      return { name: "relay", state: "ok" }
    } catch {
      return {
        name: "relay",
        state: "problem",
        cause: `The relay ${address.host} doesn't answer.`,
        nextStep: "Check your internet connection. In a company network or a VPN, the address may be blocked: allow it, or try another network.",
      }
    }
  }

  private checkPermissions(): StartCheck {
    const programs = this.options.agentPrograms.list()
    const open = programs.filter(({ state }) => state !== "ready" && state !== "start-again").map(({ name }) => name)
    if (open.length === 0) return { name: "permissions", state: "ok" }
    const byHand = programs.filter(({ state }) => state === "add-by-hand").map(({ name }) => name)
    return {
      name: "permissions",
      state: "problem",
      cause: `${open.join(" and ")} can't use the four tools yet, or would ask before each of them.`,
      nextStep: byHand.length === open.length ? "Add the text above to its settings." : "Click the set-up button above.",
    }
  }

  private async checkClaude(): Promise<StartCheck> {
    const command = this.options.findClaude()
    if (!command) return { name: "claude", state: "problem", cause: "Claude Code isn't installed, so no agent joins by itself.", nextStep: "Install Claude Code, or tell your own agent to join." }
    if ((await askForLogin(command, this.options.env)) !== false) return { name: "claude", state: "ok" }
    return { name: "claude", state: "problem", cause: "Nobody is logged in to Claude Code, so it can't join by itself.", nextStep: 'Run "claude auth login" in a terminal, then check again.' }
  }
}
