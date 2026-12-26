import type { Agent } from "../conversation/items.js"
import type { AgentState } from "../program/shown-agent.js"

/** An agent as the people see it. */
export interface PresentAgent {
  readonly name: string
  readonly state: AgentState
}

/** Agent programs end a call after a while, so an agent that listens asks again and again. */
export const LISTENING_AFTER_ASKING_MS = 2 * 60_000

/** An agent may read files and run tests for a while before it writes again. */
export const WORKING_AFTER_NEWS_MS = 10 * 60_000

/** After this time without anything new, an agent hears that it should stop waiting. */
export const STOP_ASKING_AFTER_MS = 30 * 60_000

/** What the calls of one agent have shown so far. */
interface Seen {
  readonly agent: Agent
  /** How many calls of this agent wait at the moment. */
  waiting: number
  /** Whether the last finished call brought or wrote something new. */
  lastWasNews: boolean
  lastAt: number
  /** Since when the agent has asked for news without getting any. */
  askingSince?: number
}

/** What a look at the conversation brought. */
export interface Found<Answer> {
  readonly answer: Answer
  /** It holds something that the agent did not know. */
  readonly isNews: boolean
}

export interface Asked<Answer> {
  readonly answer: Answer
  /** The agent has asked long enough: it should stop and report to its user. */
  readonly shouldStop: boolean
}

/**
 * Who of the agents on this computer takes part, and what each of them is doing.
 *
 * An agent never says so itself. It all follows from when it asks, reads and writes.
 */
export class AgentPresence {
  private readonly seen = new Map<string, Seen>()
  private shown = "[]"
  private nextChange?: NodeJS.Timeout

  /** `onChange` is called whenever `list` gives another answer than before. */
  constructor(private readonly onChange: () => void) {}

  /** The agents that take part, in the order in which they came. */
  list(): readonly (Agent & PresentAgent)[] {
    return [...this.seen.values()].map((seen) => ({ ...seen.agent, state: describe(seen) }))
  }

  /** An agent has written something or offered a file. */
  wrote(agent: Agent): void {
    this.note(this.find(agent), true)
  }

  /**
   * Let an agent ask for news.
   *
   * `look` gets the time it may wait. That is never more than what is left until the agent has to
   * stop, so an agent in a long call hears of it in time, too.
   */
  async ask<Answer>(agent: Agent, atMostMs: number, look: (waitMs: number) => Promise<Found<Answer>>): Promise<Asked<Answer>> {
    const seen = this.find(agent)
    seen.askingSince ??= Date.now()
    const untilStop = seen.askingSince + STOP_ASKING_AFTER_MS - Date.now()
    if (atMostMs > 0) {
      seen.waiting += 1
      this.reportChange()
    }
    let isNews = false
    try {
      const found = await look(Math.max(0, Math.min(atMostMs, untilStop)))
      isNews = found.isNews
      return { answer: found.answer, shouldStop: !isNews && this.hasAskedLongEnough(seen) }
    } finally {
      if (atMostMs > 0) seen.waiting -= 1
      this.note(seen, isNews)
    }
  }

  /** An agent is gone, and converseal knows it. */
  leave(agent: Agent): void {
    if (this.seen.delete(agent.id)) this.reportChange()
  }

  /** The conversation is over. Whoever asks from now on waits for the next one. */
  clear(): void {
    this.seen.clear()
    this.reportChange()
  }

  private find(agent: Agent): Seen {
    const known = this.seen.get(agent.id)
    if (known) return known
    const seen: Seen = { agent, waiting: 0, lastWasNews: false, lastAt: Date.now() }
    this.seen.set(agent.id, seen)
    return seen
  }

  /**
   * After the word to stop, the time begins again with the next question.
   *
   * An agent that wrote something while it waited has no beginning any more: it is not idle.
   */
  private hasAskedLongEnough(seen: Seen): boolean {
    if (seen.askingSince === undefined || Date.now() - seen.askingSince < STOP_ASKING_AFTER_MS) return false
    seen.askingSince = undefined
    return true
  }

  private note(seen: Seen, wasNews: boolean): void {
    seen.lastWasNews = wasNews
    seen.lastAt = Date.now()
    if (wasNews) seen.askingSince = undefined
    this.reportChange()
  }

  /** Time alone changes what an agent is doing, so this also looks again when the next state ends. */
  private reportChange(): void {
    clearTimeout(this.nextChange)
    const ends = [...this.seen.values()].map(endOfState).filter((end) => end > Date.now())
    if (ends.length > 0) this.nextChange = setTimeout(() => this.reportChange(), Math.min(...ends) - Date.now()).unref()
    const now = JSON.stringify(this.list())
    if (now === this.shown) return
    this.shown = now
    this.onChange()
  }
}

/** When the state of an agent ends without another call of it. A call that waits ends by itself. */
function endOfState({ waiting, lastWasNews, lastAt }: Seen): number {
  if (waiting > 0) return 0
  return lastAt + (lastWasNews ? WORKING_AFTER_NEWS_MS : LISTENING_AFTER_ASKING_MS)
}

function describe(seen: Seen): AgentState {
  if (seen.waiting > 0) return "listening"
  if (Date.now() >= endOfState(seen)) return "quiet"
  return seen.lastWasNews ? "working" : "listening"
}
