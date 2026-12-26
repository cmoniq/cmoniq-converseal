import type { Item } from "../src/conversation/items.js"
import { element } from "./element.js"
import { renderPortrait } from "./seats.js"

/** How many entries stay in sight while the agents write, and after a person has written again. */
const SHOWN_WHILE_RUNNING = 3
const SHOWN_AFTERWARDS = 1

const countMessages = (count: number): string => `${count} ${count === 1 ? "message" : "messages"}`

/** What the agents wrote between two messages of people: a panel in the conversation that folds itself. */
export class RunPanel {
  readonly node: HTMLElement
  private readonly entries: HTMLElement[] = []
  private readonly faces = element("span", { class: "lc-run-faces" })
  private readonly title = element("strong")
  private readonly headNode: HTMLElement
  private readonly log = element("ol", { class: "lc-log" })
  private readonly toggle = element("button", { type: "button", class: "lc-text-button" })
  private readonly writers = new Set<string>()
  private isRunning = true
  private isUnfolded = false
  private messages = 0

  constructor() {
    this.toggle.addEventListener("click", () => {
      this.isUnfolded = !this.isUnfolded
      this.refresh()
    })
    this.headNode = element("header", { class: "lc-run-head" }, this.faces, this.title, this.toggle)
    this.node = element("li", { class: "lc-run", "data-theme": "dark" }, this.headNode, this.log)
  }

  get head(): HTMLElement {
    return this.headNode
  }

  add(entry: HTMLElement, { author, kind }: Item): void {
    this.entries.push(entry)
    this.log.append(entry)
    const writer = `${author.side} ${author.agent}`
    if (author.agent !== undefined && !this.writers.has(writer)) {
      this.writers.add(writer)
      this.faces.append(renderPortrait(author.side, true))
    }
    if (kind !== "go-on") this.messages += 1
    this.refresh()
  }

  /** A person has written again: only the last word of the agents stays in sight. */
  close(): void {
    this.isRunning = false
    this.refresh()
  }

  private refresh(): void {
    const shown = this.isRunning ? SHOWN_WHILE_RUNNING : SHOWN_AFTERWARDS
    const hidden = Math.max(0, this.entries.length - shown)
    for (const [at, entry] of this.entries.entries()) entry.hidden = !this.isUnfolded && at < hidden
    // One message says by itself who wrote it.
    this.headNode.hidden = !this.isRunning && this.messages < 2
    this.title.textContent = `${countMessages(this.messages)} from the agents`
    this.toggle.hidden = hidden === 0
    this.toggle.setAttribute("aria-expanded", String(this.isUnfolded))
    this.toggle.textContent = this.isUnfolded ? "Fold" : `Show ${hidden} earlier`
  }
}
