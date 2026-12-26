import type { Item } from "../src/conversation/items.js"
import { byId, element } from "./element.js"
import type { FileView } from "./file-view.js"
import { Follower } from "./follower.js"
import { isByAgent, renderBalloon, renderGoOn, renderLogEntry, updateProgress } from "./item-view.js"
import { RunPanel } from "./run-panel.js"

/** One conversation in which the agents have panels of their own, or one room for the people and one for the agents. */
export type Layout = "one" | "two"

/** After this time, the same speaker is named again. */
const NAME_AGAIN_AFTER_MS = 5 * 60_000

const NAMES = { mine: "You", friend: "Your friend" } as const

/** Shows what is said: people in balloons, and agents in their log. */
export class TalkView {
  private readonly peopleList = byId("people-items")
  private readonly agentsList = byId("agents-items")
  private readonly people = new Follower(byId("people-scroll"), byId<HTMLButtonElement>("people-newest"))
  private readonly agents = new Follower(byId("agents-scroll"), byId<HTMLButtonElement>("agents-newest"))
  private readonly nodes = new Map<number, HTMLElement>()
  private items: Item[] = []
  private layout: Layout = "one"
  private panel?: RunPanel
  private marker?: { readonly text: HTMLElement; count: number }

  constructor(private readonly files: FileView, private readonly onChange: () => void) {}

  /** The panel in which the agents are writing at the moment. */
  get runningHead(): HTMLElement | undefined {
    return this.panel?.head
  }

  get hasAgentItems(): boolean {
    return this.items.some(isByAgent)
  }

  /** Everything that was said, for a copy of the person. */
  get said(): readonly Item[] {
    return this.items
  }

  has({ number }: Item): boolean {
    return this.nodes.has(number)
  }

  setLayout(layout: Layout): void {
    if (layout === this.layout) return
    this.layout = layout
    const items = this.items
    this.clear()
    for (const item of items) this.put(item)
    this.people.showEnd()
    this.agents.showEnd()
  }

  /** Add an entry, or draw it again when something about it has changed. */
  put(item: Item, isNew = false): void {
    const known = this.nodes.get(item.number)
    if (known) {
      this.items[this.items.findIndex(({ number }) => number === item.number)] = item
      if (updateProgress(known, item)) return
      const node = this.render(item)
      for (const name of ["data-followed", "data-continued"]) node.toggleAttribute(name, known.hasAttribute(name))
      known.replaceWith(node)
      this.nodes.set(item.number, node)
      return
    }
    const node = this.render(item)
    node.classList.toggle("is-new", isNew)
    const previous = this.items.at(-1)
    this.items.push(item)
    this.nodes.set(item.number, node)
    if (item.kind === "go-on" || isByAgent(item)) this.addToLog(item, node)
    else this.addBalloon(item, node, previous)
    byId("people-welcome").hidden = this.items.some((one) => one.kind !== "go-on" && !isByAgent(one))
    this.onChange()
  }

  clear(): void {
    this.items = []
    this.nodes.clear()
    this.peopleList.replaceChildren()
    this.agentsList.replaceChildren()
    this.panel = undefined
    this.marker = undefined
    byId("people-welcome").hidden = false
    this.onChange()
  }

  private render(item: Item): HTMLElement {
    if (item.kind === "go-on") return renderGoOn(item)
    return isByAgent(item) ? renderLogEntry(item, this.files) : renderBalloon(item, this.files)
  }

  private addBalloon(item: Item, node: HTMLElement, previous: Item | undefined): void {
    this.panel?.close()
    this.panel = undefined
    this.marker = undefined
    const isFollowing = previous !== undefined && previous.kind !== "go-on" && !isByAgent(previous) && this.isSameSpeaker(previous, item)
    if (isFollowing) this.nodes.get(previous.number)!.toggleAttribute("data-followed", true)
    this.peopleList.append(node)
    this.people.announce(item.author.side === "mine")
    if (this.layout === "two" && this.hasAgentItems) this.markPerson(item, node)
  }

  private addToLog(item: Item, node: HTMLElement): void {
    const above = this.items.at(-2)
    if (above && item.kind !== "go-on" && above.kind !== "go-on" && this.isSameSpeaker(above, item)) node.toggleAttribute("data-continued", true)
    if (this.layout === "two") {
      this.agentsList.append(node)
      this.agents.announce(false)
      this.countInPeoplesRoom(item, node)
      return
    }
    if (!this.panel) {
      this.panel = new RunPanel()
      this.peopleList.append(this.panel.node)
    }
    this.panel.add(node, item)
    this.people.announce(false)
  }

  private isSameSpeaker(one: Item, other: Item): boolean {
    return one.author.side === other.author.side && one.author.agent === other.author.agent && other.at - one.at < NAME_AGAIN_AFTER_MS
  }

  /** In the room of the people, one line stands for everything the agents have written in between. */
  private countInPeoplesRoom(item: Item, node: HTMLElement): void {
    if (item.kind === "go-on") return
    if (!this.marker) {
      const text = element("button", { type: "button" })
      text.addEventListener("click", () => this.agents.point(node))
      this.peopleList.append(element("li", { class: "lc-mark-line", "data-of": "agents" }, text))
      this.marker = { text, count: 0 }
      this.people.announce(false)
    }
    this.marker.count += 1
    this.marker.text.textContent = `${this.marker.count} ${this.marker.count === 1 ? "message" : "messages"} from the agents`
  }

  /** In the room of the agents, one line says that a person has written in between. */
  private markPerson({ author }: Item, node: HTMLElement): void {
    const last = this.agentsList.lastElementChild as HTMLElement | null
    const name = NAMES[author.side]
    if (last?.classList.contains("lc-mark-line")) {
      const text = last.firstElementChild!
      if (!text.textContent!.toLowerCase().includes(name.toLowerCase())) text.textContent = "You and your friend wrote"
      return
    }
    const text = element("button", { type: "button" }, `${name} wrote`)
    text.addEventListener("click", () => this.people.point(node))
    this.agentsList.append(element("li", { class: "lc-mark-line", "data-of": "people" }, text))
    this.agents.announce(false)
  }
}
