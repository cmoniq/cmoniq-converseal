import type { WindowState } from "../src/window/window-protocol.js"
import { button, byId, element } from "./element.js"
import { renderPortrait } from "./seats.js"
import { describeNames, hasTools, SAYING } from "./words.js"

/** Says how the agents come into the conversation, for as long as one is missing. */
export function showAgentsWelcome({ agents, programs, companion, friendTellsAgents }: WindowState, haveAgentsWritten: boolean, onCopy: () => void): void {
  const place = byId("agents-welcome")
  const mine = agents.filter(({ side }) => side === "mine").map(({ name }) => name)
  const friends = agents.filter(({ side }) => side === "friend").map(({ name }) => name)
  place.hidden = haveAgentsWritten
  if (place.hidden) return
  const ready = programs.filter(hasTools).map(({ name }) => name)
  const faces = element("div", { class: "lc-welcome-faces" }, ...agents.map(({ side }) => renderPortrait(side, true)))
  const nodes: Node[] = []
  if (mine.length === 0 && companion.name === "running") {
    nodes.push(element("p", { class: "lc-welcome-title" }, "Claude Code is joining"))
  } else if (mine.length === 0) {
    nodes.push(
      element("p", { class: "lc-welcome-title" }, "Bring in your agent"),
      element("p", {}, `Paste this into ${describeNames(ready, "or")} (in its own IDE or terminal chat — not in this converseal window):`),
      element("p", { class: "lc-saying" }, SAYING),
      button("Copy prompt for your agent", onCopy, "lc-button-brand"),
      element("p", { class: "lc-small-print" }, "Prompt your agent inside its own IDE or terminal. This converseal window is the shared chat and file-approval pane."),
    )
  } else nodes.push(faces, element("p", { class: "lc-welcome-title" }, `${describeNames([...mine, ...friends], "and")} ${mine.length + friends.length > 1 ? "are" : "is"} here`), element("p", {}, "They read along and answer when they can help."))
  // An older version of converseal doesn't tell which agents are there.
  if (friends.length === 0 && friendTellsAgents) nodes.push(element("p", { class: "lc-small-print" }, "Your friend's agent isn't here yet. Your friend sees the same hint."))
  else if (friends.length > 0 && mine.length === 0) nodes.push(element("p", { class: "lc-small-print" }, `${describeNames(friends, "and")} of your friend is here.`))
  place.replaceChildren(...nodes)
}
