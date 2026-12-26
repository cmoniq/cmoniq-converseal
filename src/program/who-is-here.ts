import { AgentPresence, type PresentAgent } from "../agents/agent-presence.js"
import { describeAuthor } from "../agents/agent-feed.js"
import type { Agent, Item } from "../conversation/items.js"
import { MAX_SHOWN_AGENTS } from "../limits.js"
import type { ShownAgent } from "./shown-agent.js"

/** Who takes part, in the words an agent reads. */
export interface Company {
  readonly you_are: string
  readonly also_here: readonly string[]
  readonly not_here_yet?: readonly string[]
}

type TellFriend = (agents: readonly PresentAgent[]) => void

/**
 * Who takes part besides the two people.
 *
 * Each program watches its own agents and tells the other one. An older version can neither tell nor
 * be told, so its agents show up once they write something.
 */
export class WhoIsHere {
  /** The agents of this computer. They may be here before a friend is connected. */
  readonly mine = new AgentPresence(() => {
    this.tellFriend?.(this.describeMine())
    this.onChange()
  })
  private friends: readonly PresentAgent[] = []
  private tellFriend?: TellFriend

  constructor(private readonly onChange: () => void) {}

  /** A friend is connected. Without `tellFriend`, the friend runs an older version. */
  begin(tellFriend: TellFriend | undefined): void {
    this.friends = []
    this.tellFriend = tellFriend
    const mine = this.describeMine()
    if (mine.length > 0) tellFriend?.(mine)
  }

  /** The friend's program has said who is there. */
  takeInFriends(agents: readonly PresentAgent[]): void {
    this.friends = agents
    this.onChange()
  }

  end(): void {
    this.tellFriend = undefined
    this.friends = []
    this.mine.clear()
  }

  /** The program of the friend says which agents are there, so a missing one is really missing. */
  get friendTells(): boolean {
    return this.tellFriend !== undefined
  }

  list(items: readonly Item[]): readonly ShownAgent[] {
    // What an agent writes can arrive before its program has told of it, and an older version never tells.
    const told = new Set(this.friends.map(({ name }) => name))
    const writers = new Set(items.flatMap(({ author: { side, agent } }) => (side === "friend" && agent !== undefined && !told.has(agent) ? [agent] : [])))
    return [
      ...this.describeMine().map((agent) => ({ side: "mine", ...agent }) as const),
      ...this.friends.map((agent) => ({ side: "friend", ...agent }) as const),
      ...[...writers].map((name) => ({ side: "friend", name }) as const),
    ]
  }

  describeFor(reader: Agent, items: readonly Item[]): Company {
    const others = this.mine.list().filter(({ id }) => id !== reader.id)
    const friends = this.list(items).filter(({ side }) => side === "friend")
    return {
      you_are: `${reader.name}, your user's agent`,
      also_here: [
        "your user",
        "the friend",
        ...others.map(({ name }) => describeAuthor({ side: "mine", agent: name }, reader)),
        ...friends.map(({ name }) => describeAuthor({ side: "friend", agent: name }, reader)),
      ],
      ...(this.friendTells && friends.length === 0 ? { not_here_yet: ["an agent of the friend"] } : {}),
    }
  }

  /** The other side never learns more than this about an agent. */
  private describeMine(): readonly PresentAgent[] {
    return this.mine
      .list()
      .slice(0, MAX_SHOWN_AGENTS)
      .map(({ name, state }) => ({ name, state }))
  }
}
