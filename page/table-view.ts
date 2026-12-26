import type { Side } from "../src/conversation/items.js"
import type { AgentState, ShownAgent } from "../src/program/shown-agent.js"
import type { AgentProgram, WindowState } from "../src/window/window-protocol.js"
import { byId } from "./element.js"
import { renderSeat, type Seat } from "./seats.js"
import { hasTools } from "./words.js"

const DOES: Readonly<Record<AgentState, string>> = { listening: "listening", working: "working", quiet: "quiet for a while" }
const IS_READY: Readonly<Record<AgentProgram["state"], string>> = {
  ready: "ready to join",
  "not-set-up": "not set up yet",
  "not-allowed": "would ask before each tool",
  "start-again": "set up. If it is open, start it again",
  "add-by-hand": "needs one more step",
}

/** Whose agents are there. An empty seat shows that one is still missing. */
function seatAgents(side: Side, agents: readonly ShownAgent[], isKnown = true): Seat[] {
  const own = agents.filter((agent) => agent.side === side)
  if (own.length === 0 && !isKnown) return [{ side, agent: "", isHere: false, name: "Their agent", note: "shows up when it writes" }]
  if (own.length === 0) return [{ side, agent: "", isHere: false, name: side === "mine" ? "Your agent" : "Their agent", note: "not here yet" }]
  return own.map(({ name, state }) => ({ side, agent: name, isHere: true, name, note: state === undefined ? "here" : DOES[state] }))
}

/** The four of a conversation, at the top of the window. */
export function showTable({ phase, agents, friendTellsAgents }: WindowState): void {
  const isOpen = phase.name === "open"
  byId("table").hidden = !isOpen
  if (!isOpen) return
  const friend: Seat = { side: "friend", isHere: !phase.interrupted, name: "Your friend", note: phase.interrupted ? "reconnecting" : "connected" }
  byId("seats-mine").replaceChildren(...[{ side: "mine", isHere: true, name: "You", note: "here" } as const, ...seatAgents("mine", agents)].map(renderSeat))
  byId("seats-friend").replaceChildren(...[friend, ...seatAgents("friend", agents, friendTellsAgents)].map(renderSeat))
  byId("bar-line").dataset.state = phase.interrupted ? "broken" : "open"
}

/** The own side before the conversation: the person, and every agent program of this computer. */
export function showMySide({ agents, programs }: WindowState): void {
  const waiting = new Set(agents.filter(({ side }) => side === "mine").map(({ name }) => name))
  const seats: Seat[] = [
    { side: "mine", isHere: true, name: "You", note: "here" },
    ...programs.map(({ name, state }): Seat => ({ side: "mine", agent: name, isHere: hasTools({ name, state }), name, note: waiting.has(name) ? "waits with you" : IS_READY[state] })),
  ]
  byId("my-side").replaceChildren(...seats.map(renderSeat))
}
