import type { WindowState } from "../src/window/window-protocol.js"
import { byId, element } from "./element.js"
import type { Layout } from "./talk-view.js"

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
  private compact = false
  private userToggled = false
  private bodyEl?: HTMLElement
  private toggleBtn?: HTMLButtonElement

  /** Collapses the non-blocking notice to a compact bar on single-column layouts unless the person expanded it. */
  setLayout(layout: Layout): void {
    this.compact = layout === "one"
    if (this.userToggled || !this.bodyEl || !this.toggleBtn) return
    this.applyExpanded(!this.compact)
  }

  show(state: WindowState): void {
    byId("stop-claude").hidden = state.phase.name !== "open" || state.companion.name !== "running"
    const note = describe(state)
    // A note that the person has closed stays closed until there is another one.
    if (note?.title === this.shown) return
    this.shown = note?.title
    this.userToggled = false
    this.bodyEl = undefined
    this.toggleBtn = undefined
    byId("companion-note").replaceChildren(...(note ? [this.render(note)] : []))
  }

  private applyExpanded(expanded: boolean): void {
    if (!this.bodyEl || !this.toggleBtn) return
    this.bodyEl.hidden = !expanded
    this.toggleBtn.setAttribute("aria-expanded", String(expanded))
    this.toggleBtn.textContent = expanded ? "Hide" : "Details"
  }

  private render({ title, nextStep }: Note): HTMLElement {
    const body = element("div", { class: "lc-ask-body" }, element("p", {}, nextStep))
    const toggle = element("button", { class: "lc-text-button", type: "button" }, "Details") as HTMLButtonElement
    const dismiss = element("button", { class: "lc-icon-button is-quiet", type: "button", "aria-label": "Close" }, "×")
    const card: HTMLElement = element(
      "section",
      { class: "lc-ask is-compact", "aria-label": title },
      element(
        "div",
        { class: "lc-ask-bar" },
        element("h3", {}, title),
        element("div", { class: "lc-ask-bar-actions" }, toggle, dismiss),
      ),
      body,
    )
    this.bodyEl = body
    this.toggleBtn = toggle
    this.applyExpanded(!this.compact)
    toggle.addEventListener("click", () => {
      this.userToggled = true
      this.applyExpanded(body.hidden)
    })
    dismiss.addEventListener("click", () => {
      card.remove()
      this.bodyEl = undefined
      this.toggleBtn = undefined
    })
    return card
  }
}
