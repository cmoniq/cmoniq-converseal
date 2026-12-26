import type { Logger } from "@cmoniq/cmoniq-logging"
import type { Outcome } from "../conversation/conversation.js"
import type { Agent } from "../conversation/items.js"
import { makeAgentName } from "../conversation/notes.js"
import { MAX_AGENT_MESSAGES_IN_A_ROW, MAX_MESSAGE_CHARACTERS } from "../limits.js"
import { startLocalServer, type LocalCall, type LocalRoutes, type LocalServer } from "../local-server.js"
import type { AgentAccess, Program } from "../program/program.js"
import type { Company } from "../program/who-is-here.js"
import { Refusal } from "../refusal.js"
import type { Found } from "./agent-presence.js"

/** What an agent sees of the conversation when it reads or waits. */
export interface AgentView {
  readonly conversation: "not open yet" | "open" | "interrupted" | "ended"
  /** Missing while no conversation is open yet. */
  readonly conversationId?: string
  /** Who takes part. Missing while no conversation is open. */
  readonly company?: Company
  readonly entries: readonly object[]
  /** Where the next reading goes on. */
  readonly cursor: number
  /** There is more to read right now. */
  readonly more: boolean
  readonly agentMessagesLeft: number
  /** The agent has asked for news long enough without getting any. */
  readonly shouldStop?: boolean
}

/** The longest time an agent may wait in one call. */
export const MAX_WAIT_SECONDS = 1_500

/** How long an agent waits when it names no time. Some agent programs end a call after a minute. */
export const DEFAULT_WAIT_SECONDS = 45

const NO_CONVERSATION = new Refusal({
  verdict: "REFUSED: no conversation is open.",
  cause: ["Only your user can open one: converseal is running, and no friend is connected."],
  wayOut: "call wait_for_message. It comes back as soon as your user has connected with the friend.",
})

const CONVERSATION_OVER = new Refusal({
  verdict: "REFUSED: the conversation is over.",
  cause: ["Your user or the friend has ended it, or the connection got lost."],
  wayOut: "tell your user what came out of it. Only your user can open another one.",
})

/** What an agent sees while there is nothing to read. */
const NOTHING_TO_READ = { entries: [], cursor: 0, more: false, agentMessagesLeft: MAX_AGENT_MESSAGES_IN_A_ROW } as const
const NOT_OPEN_YET: AgentView = { conversation: "not open yet", ...NOTHING_TO_READ }

/** What the agents may use. An agent that has taken part before hears that the conversation is over. */
function getAccess(program: Program, { conversationId }: Readonly<Record<string, unknown>>): AgentAccess {
  if (program.forAgents) return program.forAgents
  throw conversationId === undefined ? NO_CONVERSATION : CONVERSATION_OVER
}

/** Tell an agent why its message is not in the conversation, and what to do. */
function refuseMessage(why: Exclude<Outcome, { added: true }>["why"], text: string): Refusal {
  const verdict = "REFUSED: the message was not sent."
  switch (why) {
    case "empty":
      return new Refusal({ verdict, cause: ["It is empty."], wayOut: "write something." })
    case "too-long":
      return new Refusal({
        verdict,
        cause: [`It has ${text.length} characters; a message has at most ${MAX_MESSAGE_CHARACTERS}.`],
        wayOut: "say it in fewer words, or write it into a file and offer that with offer_file.",
      })
    case "interrupted":
      return new Refusal({
        verdict,
        cause: ["The connection to the friend is broken at the moment. It usually comes back by itself."],
        wayOut: "call wait_for_message, then send the message again.",
      })
    case "paused":
      return new Refusal({
        verdict,
        cause: [`The agents have sent ${MAX_AGENT_MESSAGES_IN_A_ROW} messages in a row, so a person has to agree before they go on.`],
        wayOut: "call wait_for_message. It returns when a person lets the agents go on or writes something.",
      })
    default:
      return CONVERSATION_OVER
  }
}

function readAgent({ agent }: Readonly<Record<string, unknown>>): Agent {
  const { id, name } = (agent ?? {}) as Partial<Agent>
  if (typeof id !== "string" || typeof name !== "string") throw new Error("the call does not say which agent makes it")
  return { id, name: makeAgentName(name) }
}

/** Read a number that an agent may leave out. */
function readNumber(name: string, value: unknown): number | undefined {
  if (value === undefined || (typeof value === "number" && value >= 1)) return value
  throw new Refusal({
    verdict: `REFUSED: "${name}" has to be a number from 1 on.`,
    cause: [`It is ${JSON.stringify(value)}.`],
    wayOut: "leave it out, or name a whole number.",
  })
}

/** What agents may do. No route here opens or ends a conversation, answers for a file or ends a pause. */
function routesOfAgents(program: Program): LocalRoutes {
  const view = (access: AgentAccess, agent: Agent, cursor: number, withOwn: boolean): AgentView => {
    const isOver = program.forAgents?.conversationId !== access.conversationId
    return {
      conversation: isOver ? "ended" : access.isInterrupted() ? "interrupted" : "open",
      conversationId: access.conversationId,
      ...(isOver ? {} : { company: access.describeCompany(agent) }),
      ...access.feed.read(agent, cursor, withOwn),
      agentMessagesLeft: access.messagesLeft(),
    }
  }
  /** The conversation that an agent took part in is over, and no other one is open. */
  const describeEnd = ({ conversationId }: Readonly<Record<string, unknown>>): AgentView | undefined =>
    program.forAgents || typeof conversationId !== "string" ? undefined : { conversation: "ended", conversationId, ...NOTHING_TO_READ }
  const ask = async (agent: Agent, atMostMs: number, look: (waitMs: number) => Promise<Found<AgentView>>): Promise<AgentView> => {
    const { answer, shouldStop } = await program.agentPresence.ask(agent, atMostMs, look)
    return { ...answer, shouldStop }
  }
  /** A cursor counts only in the conversation it comes from. */
  const cursorIn = (access: AgentAccess, body: Readonly<Record<string, unknown>>): number =>
    body.conversationId === access.conversationId ? Number(body.cursor) : 0

  return {
    "GET /status": () => {
      const access = program.forAgents
      return { conversation: access ? (access.isInterrupted() ? "interrupted" : "open") : "none" }
    },
    "POST /read": async ({ readJson }) => {
      const body = await readJson()
      const end = describeEnd(body)
      if (end) return end
      const access = getAccess(program, body)
      const [agent, cursor, from] = [readAgent(body), cursorIn(access, body), readNumber("from", body.from)]
      return ask(agent, 0, async () => ({
        answer: view(access, agent, from === undefined ? cursor : access.feed.cursorBefore(from), from !== undefined),
        // Whoever reads old entries again has not received anything new.
        isNews: access.feed.hasNews(agent, cursor),
      }))
    },
    "POST /wait": async ({ readJson, signal }: LocalCall) => {
      const body = await readJson()
      const end = describeEnd(body)
      if (end) return end
      const agent = readAgent(body)
      const seconds = Math.min(readNumber("seconds", body.seconds) ?? DEFAULT_WAIT_SECONDS, MAX_WAIT_SECONDS)
      return ask(agent, seconds * 1_000, async (waitMs) => {
        const access = program.forAgents
        if (!access) {
          const opened = await program.waitForConversation(waitMs, signal)
          return opened ? { answer: view(opened, agent, 0, false), isNews: true } : { answer: NOT_OPEN_YET, isNews: false }
        }
        const cursor = cursorIn(access, body)
        await access.feed.waitForNews(agent, cursor, waitMs, signal)
        const answer = view(access, agent, cursor, false)
        return { answer, isNews: answer.conversation === "ended" || access.feed.hasNews(agent, cursor) }
      })
    },
    "POST /say": async ({ readJson }) => {
      const body = await readJson()
      const access = getAccess(program, body)
      const [agent, text] = [readAgent(body), String(body.text ?? "")]
      const outcome = await access.say(agent, text)
      if (!outcome.added) throw refuseMessage(outcome.why, text)
      program.agentPresence.wrote(agent)
      const unread = access.feed.read(agent, cursorIn(access, body)).entries.length
      return { sentAs: outcome.number, unread, agentMessagesLeft: access.messagesLeft() }
    },
    "POST /offer": async ({ readJson }) => {
      const body = await readJson()
      const access = getAccess(program, body)
      const [agent, reason] = [readAgent(body), typeof body.reason === "string" ? body.reason : undefined]
      const { file } = await access.offerFile(agent, String(body.path ?? ""), reason)
      program.agentPresence.wrote(agent)
      return { name: file.name, bytes: file.size }
    },
  }
}

/** Open the entrance for the agents of this computer. */
export function openAgentDoor(program: Program, key: string, log: Pick<Logger, "warn">): Promise<LocalServer> {
  return startLocalServer({ routes: routesOfAgents(program), key, log })
}
