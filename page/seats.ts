import type { Side } from "../src/conversation/items.js"
import { element } from "./element.js"

/** Somebody at the table: a person, or an agent of one of them. */
export interface Seat {
  readonly side: Side
  /** The program of an agent. A person has none. */
  readonly agent?: string
  readonly isHere: boolean
  readonly name: string
  readonly note: string
}

const SVG = "http://www.w3.org/2000/svg"

/** The same shapes as in the conversation: people are balloons, and agents are boxes. */
const SHAPES = {
  person: '<path class="is-shape" d="M14 3C20.6 3 25 7 25 12.6C25 18.2 20.4 22 14.2 22L12.4 21.9L6.6 25.6L7 20.3C4.5 18.6 3 16 3 12.6C3 7 7.4 3 14 3Z"/><g class="is-sign"><circle cx="9.4" cy="12.6" r="1.6"/><circle cx="14" cy="12.6" r="1.6"/><circle cx="18.6" cy="12.6" r="1.6"/></g>',
  agent: '<rect class="is-shape" x="3" y="4" width="22" height="20" rx="2"/><path class="is-sign" d="M8.4 10L12.6 14L8.4 18M14.8 18.2H19.8"/>',
} as const

/** The small picture of somebody. It only repeats what the name next to it says. */
export function renderPortrait(side: Side, isAgent: boolean): SVGElement {
  const portrait = document.createElementNS(SVG, "svg")
  for (const [name, value] of Object.entries({ class: "lc-portrait", viewBox: "0 0 28 28", "aria-hidden": "true" })) portrait.setAttribute(name, value)
  portrait.dataset.kind = isAgent ? "agent" : "person"
  portrait.dataset.side = side
  portrait.innerHTML = SHAPES[isAgent ? "agent" : "person"]
  return portrait
}

export function renderSeat({ side, agent, isHere, name, note }: Seat): HTMLLIElement {
  return element(
    "li",
    { class: "lc-seat", "data-here": String(isHere), title: `${name}: ${note}` },
    renderPortrait(side, agent !== undefined),
    element("span", { class: "lc-seat-name" }, name),
    element("span", { class: "lc-seat-note" }, note),
  )
}
