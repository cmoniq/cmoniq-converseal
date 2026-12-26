import type { Side } from "../conversation/items.js"

// Only types: the page of the window reads them as well, and knows nothing of Node.js.

/**
 * What an agent is doing, as far as its calls tell.
 *
 * - `listening`: it waits for a message, or it has just asked in vain for news.
 * - `working`: it wrote or read something new a short while ago and has not asked for news since.
 * - `quiet`: neither of the two. It may have finished, or its program may be closed.
 */
export type AgentState = "listening" | "working" | "quiet"

/** An agent of either side, as the window shows it. */
export interface ShownAgent {
  readonly side: Side
  readonly name: string
  /** Missing for an agent of a friend whose older version doesn't tell. */
  readonly state?: AgentState
}
