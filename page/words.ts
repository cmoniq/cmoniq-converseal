import type { Author } from "../src/conversation/items.js"
import type { AgentProgram, WhyNotAdded, WindowLimits } from "../src/window/window-protocol.js"

const UNITS = ["KB", "MB"] as const
const STEP = 1024

const oneDecimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 })
const wholeNumber = new Intl.NumberFormat("en")
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" })

export const describeNumber = (value: number): string => wholeNumber.format(value)
export const describeTime = (at: number): string => clock.format(at)

export const describeCharacters = (count: number): string => `${wholeNumber.format(count)} ${count === 1 ? "character" : "characters"}`

/** A size as a person reads it. */
export function describeSize(bytes: number): string {
  if (bytes < STEP) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`
  const isLarge = bytes >= STEP * STEP
  return `${oneDecimal.format(bytes / (isLarge ? STEP * STEP : STEP))} ${UNITS[isLarge ? 1 : 0]}`
}

/** The name of whoever wrote something, and on whose behalf. */
export function describeAuthor({ side, agent }: Author): { name: string; role?: string } {
  if (agent === undefined) return { name: side === "mine" ? "You" : "Your friend" }
  return { name: agent, role: side === "mine" ? "your agent" : "your friend's agent" }
}

/** Tell a person what became of the conversation. At first, nobody knows whether every file can be deleted. */
export function describeDeletion(filesDeleted: boolean | undefined): string {
  if (filesDeleted === undefined) return "Its files are being deleted on this computer."
  if (filesDeleted) return "Its files are deleted on this computer."
  return "Another program still has a file open; the next start of converseal deletes it."
}

/** Tell a person why something is not in the conversation. */
export function describeWhyNot(why: WhyNotAdded, limits: WindowLimits): string {
  switch (why) {
    case "empty":
      return "There is nothing to send."
    case "too-long":
      return `A message has at most ${describeCharacters(limits.messageCharacters)}. Send a longer text as a file.`
    case "too-large":
      return `A file has at most ${describeSize(limits.fileBytes)}.`
    case "interrupted":
      return "The connection is broken at the moment. Try again when it is back."
    case "over":
      return "The conversation is over."
    case "paused":
      return "The agents are waiting for a person."
    case "not-paused":
      return "The agents are already going on."
  }
}

/** What a person says to an agent, so that it joins. The problem itself is written once, in the conversation. */
export const SAYING = "Join my converseal conversation."

/** Several names in one sentence. */
export function describeNames(names: readonly string[], link: "and" | "or"): string {
  if (names.length === 0) return "your agent"
  if (names.length === 1) return names[0]!
  return `${names.slice(0, -1).join(", ")} ${link} ${names.at(-1)}`
}

/** Whether an agent program can join, at the latest after it was started again. */
export const hasTools = ({ state }: AgentProgram): boolean => state === "ready" || state === "start-again" || state === "not-allowed"
