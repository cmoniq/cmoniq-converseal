import type { FileItem, GoOnItem, Item, MessageItem } from "../src/conversation/items.js"
import { element } from "./element.js"
import type { FileView } from "./file-view.js"
import { foldWhenLong } from "./fold.js"
import { renderText } from "./message-text.js"
import { renderPortrait } from "./seats.js"
import { describeAuthor, describeSize, describeTime } from "./words.js"

export type Said = MessageItem | FileItem

const SVG = "http://www.w3.org/2000/svg"
/** The filling covers the outline of the balloon, and the line begins inside that outline. */
const TAIL = { "is-filling": "M3 0C5 9 3 16 -3 21C8 20 19 13 22 0Z", "is-line": "M3.3 1.3C5 9 3 16 -3 21C8 20 19 13 21.7 1.3" } as const

export const isByAgent = ({ author }: Item): boolean => author.agent !== undefined

/** The tail of a balloon. It leads to the name of whoever speaks. */
function renderTail(): SVGElement {
  const tail = document.createElementNS(SVG, "svg")
  for (const [name, value] of Object.entries({ class: "lc-balloon-tail", viewBox: "-5 0 30 23", "aria-hidden": "true" })) tail.setAttribute(name, value)
  for (const [name, d] of Object.entries(TAIL)) {
    const path = document.createElementNS(SVG, "path")
    path.setAttribute("class", name)
    path.setAttribute("d", d)
    tail.append(path)
  }
  return tail
}

function renderWho({ number, at, author }: Item): HTMLElement {
  const { name, role } = describeAuthor(author)
  return element(
    "header",
    { class: "lc-who" },
    renderPortrait(author.side, author.agent !== undefined),
    element("strong", {}, name),
    role === undefined ? undefined : element("span", { class: "lc-who-role" }, role),
    element("time", { datetime: new Date(at).toISOString() }, describeTime(at)),
    element("span", { class: "lc-who-number" }, `#${number}`),
  )
}

function renderFile(item: FileItem, files: FileView): Node[] {
  const { number, author, file } = item
  const nodes: Node[] = [element("p", { class: "lc-file-name" }, file.name, element("span", { class: "lc-small-print" }, describeSize(file.size)))]
  if (file.path !== undefined && file.look !== undefined) {
    const shown = { name: file.name, size: file.size, look: file.look, source: `/api/file?number=${number}` } as const
    const preview = files.renderPreview(shown)
    if (preview) nodes.push(preview)
    const buttons = files.renderButtons(shown, author.side === "friend")
    if (buttons.length > 0) nodes.push(element("div", { class: "row" }, ...buttons))
  }
  if (file.state === "failed") nodes.push(element("p", { class: "lc-file-problem" }, "This file did not arrive. It can be sent again."))
  if (file.state === "moving") {
    const label = author.side === "mine" ? `Sending ${file.name}` : `Receiving ${file.name}`
    nodes.push(element("progress", { class: "lc-progress", max: String(file.size), value: String(file.movedBytes), "aria-label": label }))
  }
  return nodes
}

function renderContent(item: Said, files: FileView): HTMLElement {
  const content = element("div", { class: "lc-said-content lc-formatted", dir: "auto" }, ...(item.kind === "message" ? renderText(item.text) : renderFile(item, files)))
  return item.kind === "message" ? foldWhenLong(content) : content
}

/** A person speaks: a round balloon of paper, whose tail leads to the name. */
export function renderBalloon(item: Said, files: FileView): HTMLLIElement {
  const balloon = element("div", { class: "lc-balloon", "data-theme": "light" }, renderContent(item, files))
  balloon.append(renderTail())
  return element("li", { class: "lc-said", "data-side": item.author.side }, renderWho(item), balloon)
}

/** An agent writes: a line in the log of the agents, without a balloon. */
export function renderLogEntry(item: Said, files: FileView): HTMLLIElement {
  return element("li", { class: "lc-log-entry", "data-side": item.author.side }, renderWho(item), renderContent(item, files))
}

/** A person let the agents go on. It belongs to the log, because it says why they write again. */
export function renderGoOn({ author }: GoOnItem): HTMLLIElement {
  return element("li", { class: "lc-log-note" }, `${author.side === "mine" ? "You" : "Your friend"} let the agents go on`)
}

/** Move the progress of a file on, without drawing the entry again. Says whether that was enough. */
export function updateProgress(node: HTMLElement, item: Item): boolean {
  const progress = node.querySelector("progress")
  if (!progress || item.kind !== "file" || item.file.state !== "moving") return false
  progress.value = item.file.movedBytes
  return true
}
