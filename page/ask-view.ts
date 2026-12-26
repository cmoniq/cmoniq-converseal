import type { WindowOutcome, WindowState, WindowWaitingFile } from "../src/window/window-protocol.js"
import { button, element } from "./element.js"
import type { FileView } from "./file-view.js"
import type { ProgramClient } from "./program-client.js"
import { describeSize } from "./words.js"

/** What waits for a click of the person: files of agents, and agents that have paused. */
export class AskView {
  private readonly waiting = new Map<number, HTMLElement>()
  private pause?: HTMLElement

  constructor(
    private readonly place: HTMLElement,
    private readonly client: ProgramClient,
    private readonly files: FileView,
    private readonly onOutcome: (outcome: WindowOutcome) => void,
    private readonly onProblem: (problem: string) => void,
  ) {}

  /** The number of clicks that are waited for. */
  get count(): number {
    return this.waiting.size + (this.pause ? 1 : 0)
  }

  update({ waitingFiles, agentsPaused }: WindowState, agentMessagesInARow: number): void {
    for (const [id, card] of this.waiting) {
      if (waitingFiles.some((file) => file.id === id)) continue
      card.remove()
      this.waiting.delete(id)
    }
    for (const file of waitingFiles) {
      if (this.waiting.has(file.id)) continue
      const card = this.renderWaitingFile(file)
      this.waiting.set(file.id, card)
      this.place.append(card)
    }
    if (!agentsPaused) {
      this.pause?.remove()
      this.pause = undefined
    } else if (!this.pause) {
      this.pause = this.renderPause(agentMessagesInARow)
      this.place.prepend(this.pause)
    }
  }

  private renderWaitingFile(file: WindowWaitingFile): HTMLElement {
    const shown = { ...file, source: `/api/waiting-file?id=${file.id}` } as const
    const allowClicks = (isAllowed: boolean): void => {
      for (const node of card.querySelectorAll("button")) node.disabled = !isAllowed
    }
    const answer = async (send: boolean): Promise<void> => {
      allowClicks(false)
      try {
        const outcome = await this.client.ask<WindowOutcome | Record<string, never>>("/api/answer", { id: file.id, send })
        if ("added" in outcome) this.onOutcome(outcome as WindowOutcome)
      } catch (error) {
        this.onProblem((error as Error).message)
        allowClicks(true)
      }
    }
    const card: HTMLElement = element(
      "section",
      { class: "lc-ask", "aria-label": `${file.agent} wants to send ${file.name}` },
      element("h3", {}, `${file.agent} wants to send this file to your friend`),
      element(
        "div",
        { class: "lc-ask-body" },
        file.reason === undefined ? undefined : element("p", { dir: "auto" }, `“${file.reason}”`),
        element("p", { class: "lc-file-name" }, file.name, element("span", { class: "lc-small-print" }, describeSize(file.size))),
        element("p", { class: "lc-small-print" }, `From ${file.source}`),
        this.files.renderPreview(shown),
      ),
      element(
        "div",
        { class: "lc-ask-answers" },
        button("Send it", () => void answer(true), "lc-button-primary"),
        button("Don't send", () => void answer(false)),
        ...this.files.renderButtons(shown, false),
      ),
    )
    return card
  }

  private renderPause(agentMessagesInARow: number): HTMLElement {
    const letThemGoOn = (): void => void this.client.ask("/api/go-on").catch((error: Error) => this.onProblem(error.message))
    const goOn = button("Let them go on", letThemGoOn, "lc-button-primary")
    return element(
      "section",
      { class: "lc-ask", "aria-label": "The agents are waiting for one of you" },
      element("h3", {}, "The agents are waiting for one of you"),
      element("div", { class: "lc-ask-body" }, element("p", {}, `They have written ${agentMessagesInARow} messages in a row. Write something, or let them go on.`)),
      element("div", { class: "lc-ask-answers" }, goOn),
    )
  }
}
