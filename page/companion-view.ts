import type { WindowState } from "../src/window/window-protocol.js"
import { button, byId, element } from "./element.js"

/** What a person has to know about the Claude Code that joins by itself. */
interface Note {
  readonly title: string
  readonly nextStep: string
}

function describe({ phase, companion }: WindowState): Note | undefined {
  if (phase.name !== "open") return undefined
  if (companion.name === "problem") return { title: companion.cause, nextStep: companion.nextStep }
  if (companion.name !== "running" || companion.canReadFiles) return undefined
  return {
    title: "Claude Code is here, but it can't read any files",
    nextStep: "You started converseal in your home folder or above it. To let Claude Code read a project, go to its folder in the terminal before you start converseal the next time: cd path/to/your/project",
  }
}

/** The button that sends Claude Code away, and what went wrong with it. */
export class CompanionView {
  private shown?: string

  show(state: WindowState): void {
    byId("stop-claude").hidden = state.phase.name !== "open" || state.companion.name !== "running"
    const note = describe(state)
    // A note that the person has closed stays closed until there is another one.
    if (note?.title === this.shown) return
    this.shown = note?.title
    byId("companion-note").replaceChildren(...(note ? [this.render(note)] : []))
  }

  private render({ title, nextStep }: Note): HTMLElement {
    const card: HTMLElement = element(
      "section",
      { class: "lc-ask", "aria-label": title },
      element("h3", {}, title),
      element("div", { class: "lc-ask-body" }, element("p", {}, nextStep)),
      element("div", { class: "lc-ask-answers" }, button("Close", () => card.remove())),
    )
    return card
  }
}
