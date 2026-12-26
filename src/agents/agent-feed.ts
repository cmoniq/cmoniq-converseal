import type { Agent, Item } from "../conversation/items.js"

/**
 * What an agent may see: everything in the conversation, and how its own files were answered.
 */
export type FeedEntry =
  | { readonly kind: "item"; readonly item: Item }
  /** The user has answered a file of an agent. */
  | { readonly kind: "answer"; readonly agentId: string; readonly fileName: string; readonly sentAs?: number }

/** The most text one answer brings: longer ones are cut off or put aside by some agent programs. */
const MAX_ANSWER_CHARACTERS = 30_000

/** What an agent reads at once. */
export interface FeedPage {
  readonly entries: readonly object[]
  /** Where the next reading goes on. */
  readonly cursor: number
  readonly more: boolean
}

/** The conversation as the agents of this computer read it, entry by entry. */
export class AgentFeed {
  private readonly entries: FeedEntry[] = []
  private waiters: (() => void)[] = []
  private closed = false

  add(entry: FeedEntry): void {
    this.entries.push(entry)
    this.wake()
  }

  /** The place of an item in the feed, so that an agent can read from there again. */
  cursorBefore(number: number): number {
    const index = this.entries.findIndex((entry) => entry.kind === "item" && entry.item.number >= number)
    return index === -1 ? this.entries.length : index
  }

  /**
   * Read from a cursor on, up to an amount that every agent program takes in at once.
   *
   * What the agent wrote itself is left out, unless it asks for it.
   */
  read(agent: Agent, cursor: number, withOwn = false): FeedPage {
    const entries: object[] = []
    let characters = 0
    let next = cursor
    while (next < this.entries.length) {
      const entry = this.entries[next]!
      const described = withOwn || isNews(entry, agent) ? describeEntry(entry, agent) : undefined
      if (described) {
        characters += JSON.stringify(described).length
        if (entries.length > 0 && characters > MAX_ANSWER_CHARACTERS) break
        entries.push(described)
      }
      next += 1
    }
    return { entries, cursor: next, more: next < this.entries.length }
  }

  /** Whether there is something from a cursor on that the agent didn't write itself. */
  hasNews(agent: Agent, cursor: number): boolean {
    return this.entries.slice(cursor).some((entry) => isNews(entry, agent))
  }

  /** Wait until there is something the agent didn't write itself, or the time is up. */
  async waitForNews(agent: Agent, cursor: number, milliseconds: number, signal: AbortSignal): Promise<void> {
    const until = AbortSignal.any([signal, AbortSignal.timeout(milliseconds)])
    while (!this.closed && !until.aborted && !this.hasNews(agent, cursor)) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve)
        until.addEventListener("abort", () => resolve(), { once: true })
      })
    }
  }

  /** The conversation is over: nobody has to wait any longer. */
  close(): void {
    this.closed = true
    this.wake()
  }

  private wake(): void {
    for (const resolve of this.waiters.splice(0)) resolve()
  }
}

/** An agent knows what it wrote itself. That a file of its own got lost on the way is news. */
function isNews(entry: FeedEntry, agent: Agent): boolean {
  if (entry.kind === "answer") return entry.agentId === agent.id
  const { item } = entry
  return item.author.agentId !== agent.id || (item.kind === "file" && item.file.state === "failed")
}

/** Who wrote something, in words that leave no doubt on whose behalf. */
export function describeAuthor({ side, agent: name, agentId }: Item["author"], reader: Agent): string {
  if (side === "friend") return name === undefined ? "the friend" : `the friend's agent ${name}`
  if (name === undefined) return "your user"
  return agentId === reader.id ? "you" : `another agent of your user, ${name}`
}

/**
 * An entry as an agent reads it.
 *
 * It is an object and not a line of text: in JSON nobody can write a message that looks like
 * the beginning of the next one.
 */
function describeEntry(entry: FeedEntry, reader: Agent): object | undefined {
  if (entry.kind === "answer") {
    if (entry.agentId !== reader.id) return undefined
    return entry.sentAs === undefined
      ? { event: `Your user decided not to send ${entry.fileName}.` }
      : { event: `Your user agreed. ${entry.fileName} was sent.`, number: entry.sentAs }
  }
  const { item } = entry
  const base = { number: item.number, from: describeAuthor(item.author, reader) }
  if (item.kind === "message") return { ...base, text: item.text }
  if (item.kind === "go-on") return { ...base, event: "The agents may go on." }
  const { name, size, state, path } = item.file
  return { ...base, file: state === "complete" ? { name, bytes: size, path } : { name, bytes: size, problem: "The file did not arrive." } }
}
