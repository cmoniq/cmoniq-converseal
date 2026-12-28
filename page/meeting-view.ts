import type { AgentProgram, StartCommand, WindowState } from "../src/window/window-protocol.js"
import { showChecks } from "./checks-view.js"
import { button, byId, element } from "./element.js"
import { writeInvitation } from "../src/invitation.js"
import { PhraseField } from "./phrase-field.js"
import type { ProgramClient } from "./program-client.js"
import { showMySide } from "./table-view.js"
import { describeNames, hasTools, SAYING } from "./words.js"

const HEADINGS = {
  start: { title: "Solve it together", lead: "You, a friend and both your coding agents, in one conversation that nobody else can read." },
  connecting: { title: "Solve it together", lead: "You, a friend and both your coding agents, in one conversation that nobody else can read." },
  waiting: { title: "Invite your friend", lead: "Your friend gets everything in one message: the command that starts converseal, and the six words." },
} as const

/** From the first start to the connection: two sides, and the seal in between. */
export class MeetingView {
  private readonly words: PhraseField
  private phrase = ""
  private startCommand!: StartCommand

  constructor(private readonly client: ProgramClient, private readonly showToast: (text: string) => void) {
    const connect = byId<HTMLButtonElement>("connect")
    this.words = new PhraseField(byId("phrase"), (isComplete) => {
      connect.disabled = !isComplete
      connect.classList.toggle("lc-button-brand", isComplete)
      if (isComplete) connect.focus()
    })
    const act = (path: `/api/${string}`, body?: object): void => {
      this.client.ask(path, body).catch((error: Error) => showToast(error.message))
    }
    byId("start-form").addEventListener("submit", (event) => {
      event.preventDefault()
      act("/api/start")
    })
    byId("join-form").addEventListener("submit", (event) => {
      event.preventDefault()
      act("/api/join", { phrase: this.words.value })
    })
    byId("set-up-agents").addEventListener("click", () => act("/api/set-up"))
    byId("copy-invitation").addEventListener("click", () => this.copy(writeInvitation(this.phrase, this.startCommand), "Copied. Send the invitation to your friend."))
    byId("copy-phrase").addEventListener("click", () => this.copy(this.phrase, "Copied. Send the words to your friend."))
    for (const node of document.querySelectorAll(".lc-saying")) node.textContent = SAYING
    for (const node of document.querySelectorAll("[data-copy-saying]")) node.addEventListener("click", () => this.copySaying())
  }

  copySaying(): void {
    this.copy(SAYING, "Copied. Paste it into your agent's own IDE/CLI chat — not into this converseal window.")
  }

  /** What a friend runs. The program knows it. */
  setStartCommand(startCommand: StartCommand): void {
    this.startCommand = startCommand
  }

  show(state: WindowState): void {
    const { phase, programs, agents, companion, checks } = state
    if (phase.name !== "start" && phase.name !== "connecting" && phase.name !== "waiting") return this.words.clear()
    const { title, lead } = HEADINGS[phase.name]
    byId("meeting-title").textContent = title
    byId("meeting-lead").textContent = lead
    byId("meeting-line").dataset.state = phase.name
    showMySide(state)
    const missing = programs.filter(({ state }) => state === "not-set-up" || state === "not-allowed")
    byId("set-up").hidden = missing.length === 0
    byId("set-up-agents").textContent = missing.length === 1 ? `Set up ${missing[0]!.name}` : missing.length === 2 ? "Set up both agents" : `Set up all ${missing.length} agents`
    const ready = programs.filter(hasTools).map(({ name }) => name)
    this.showByHand(programs)
    showChecks(checks, () => void this.client.ask("/api/check").catch((error: Error) => this.showToast(error.message)))
    const isWaiting = agents.some(({ side }) => side === "mine")
    byId("hand-over").toggleAttribute("data-is-done", isWaiting || ready.length === 0)
    const claudeJoins = checks.some(({ name, state }) => name === "claude" && state === "ok")
    const byItself = companion.canReadFiles ? `Claude Code joins by itself and can read the files in ${companion.folder}.` : "Claude Code joins by itself, but without access to files."
    byId("hand-over-lead").textContent = claudeJoins
      ? `${byItself} To bring an open agent instead, paste this into your agent's own IDE/CLI chat (not this window):`
      : `To bring ${describeNames(ready, "or")} in early, paste this into its own IDE/CLI chat (not this window). It waits with you:`
    if (phase.name === "start" && phase.problem !== undefined) this.words.showProblem(phase.problem)
    if (phase.name === "waiting" && phase.phrase !== this.phrase) this.showPhrase(phase.phrase)
  }

  /** A program that keeps its settings itself needs a text from the person. */
  private showByHand(programs: readonly AgentProgram[]): void {
    const open = programs.flatMap(({ name, textToAdd }) => (textToAdd === undefined ? [] : [{ name, textToAdd }]))
    byId("by-hand").replaceChildren(
      ...open.flatMap(({ name, textToAdd }) => [
        element("p", {}, `${name} keeps its settings itself. Add this to its MCP servers, then start it again:`),
        element("pre", { class: "lc-text-well is-wrapped", tabindex: "0" }, textToAdd),
        button("Copy the text", () => this.copy(textToAdd, `Copied. Add it to the MCP servers of ${name}.`)),
      ]),
    )
  }

  private showPhrase(phrase: string): void {
    this.phrase = phrase
    byId("phrase-shown").replaceChildren(
      ...phrase.split(" ").flatMap((word) => {
        const tile = document.createElement("span")
        tile.textContent = word
        return [tile, " "]
      }),
    )
    byId("invitation").textContent = writeInvitation(phrase, this.startCommand)
  }

  private copy(text: string, done: string): void {
    navigator.clipboard.writeText(text).then(
      () => this.showToast(done),
      () => this.showToast("The browser did not allow copying. Select the text and copy it."),
    )
  }
}
