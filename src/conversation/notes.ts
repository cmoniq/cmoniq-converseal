import type { PresentAgent } from "../agents/agent-presence.js"
import { MAX_FILE_BYTES, MAX_MESSAGE_CHARACTERS, MAX_SHOWN_AGENTS } from "../limits.js"
import type { AnnouncedFile } from "./session-files.js"

/**
 * What this program understands beyond version 0.1.0. It is part of the greeting.
 *
 * A program ends the conversation when it gets a note that it does not know, so a newer kind of
 * note goes only to a program that has named it here.
 */
export const KNOWS_AGENTS_NOTE = "agents"

/**
 * What the two programs tell each other about the conversation.
 *
 * The program of the host numbers everything, so both sides hold the same conversation in the
 * same order. A note never claims who is speaking: what arrives here was written on the other
 * side, and what is `accepted` is what this side had asked for. Nobody can put words into the
 * mouth of this side.
 */
export type Note =
  /** From the guest: please add this. */
  | { readonly t: "ask"; readonly ref: number; readonly content: Content }
  /** From the host: your request got this number. */
  | { readonly t: "accepted"; readonly ref: number; readonly number: number }
  | { readonly t: "declined"; readonly ref: number; readonly why: DeclinedBecause }
  /** From the host: the host's side added this. */
  | { readonly t: "added"; readonly number: number; readonly content: Content }
  /** From the side that receives a file: it is there, or it could not be stored. */
  | { readonly t: "file-result"; readonly number: number; readonly complete: boolean }
  /** From the side that sends a file: it can't be read any more. */
  | { readonly t: "file-gone"; readonly number: number }
  /** Which agents of the other side take part. Only for a program that knows this note. */
  | { readonly t: "agents"; readonly agents: readonly PresentAgent[] }
  /** From one window to the other. Screen sharing will set itself up with these. */
  | { readonly t: "window"; readonly topic: string; readonly data: unknown }

export type Content =
  | { readonly kind: "message"; readonly agent?: string; readonly text: string }
  | ({ readonly kind: "file"; readonly agent?: string } & AnnouncedFile)
  | { readonly kind: "go-on" }

const DECLINED_BECAUSE = ["paused", "not-paused"] as const
export type DeclinedBecause = (typeof DECLINED_BECAUSE)[number]

const AGENT_STATES = ["listening", "working", "quiet"] as const satisfies readonly PresentAgent["state"][]

const MAX_AGENT_NAME_CHARACTERS = 40
const MAX_TOPIC_CHARACTERS = 40
const MAX_FILE_NAME_CHARACTERS = 255
const SHA256_PATTERN = /^[0-9a-f]{64}$/

/** The largest message from window to window. The setup of a screen share needs about 5 KB. */
export const MAX_WINDOW_MESSAGE_CHARACTERS = 64 * 1024

/**
 * The other side sent something that no converseal program sends.
 *
 * The message ends up in the log, so it names the rule and never what the other side wrote.
 */
export class BrokenRuleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "BrokenRuleError"
  }
}

type Fields = Readonly<Record<string, unknown>>

function readFields(value: unknown, what: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new BrokenRuleError(`${what} is no object`)
  return value as Fields
}

function readText(fields: Fields, name: string, maxCharacters: number): string {
  const value = fields[name]
  if (typeof value !== "string" || value.length === 0 || value.length > maxCharacters) {
    throw new BrokenRuleError(`"${name}" is no text of 1 to ${maxCharacters} characters`)
  }
  return value
}

function readCount(fields: Fields, name: string, max = Number.MAX_SAFE_INTEGER): number {
  const value = fields[name]
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > max) {
    throw new BrokenRuleError(`"${name}" is no whole number from 0 to ${max}`)
  }
  return value as number
}

function readAgent(fields: Fields): { agent?: string } {
  return fields.agent === undefined ? {} : { agent: makeAgentName(readText(fields, "agent", MAX_AGENT_NAME_CHARACTERS)) }
}

/** The name of an agent program as a person reads it: `claude-code` is "Claude Code". */
export function makeAgentName(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}. ]+/gu, " ").trim().split(/\s+/)
  const readable = words.map((word) => word.slice(0, 1).toUpperCase() + word.slice(1)).join(" ")
  return readable.slice(0, MAX_AGENT_NAME_CHARACTERS) || "Agent"
}

function readContent(value: unknown): Content {
  const fields = readFields(value, "the content")
  switch (fields.kind) {
    case "message":
      return { kind: "message", ...readAgent(fields), text: readText(fields, "text", MAX_MESSAGE_CHARACTERS) }
    case "file": {
      const sha256 = readText(fields, "sha256", 64)
      if (!SHA256_PATTERN.test(sha256)) throw new BrokenRuleError('"sha256" is no checksum')
      return {
        kind: "file",
        ...readAgent(fields),
        name: readText(fields, "name", MAX_FILE_NAME_CHARACTERS),
        size: readCount(fields, "size", MAX_FILE_BYTES),
        sha256,
      }
    }
    case "go-on":
      return { kind: "go-on" }
    default:
      throw new BrokenRuleError("the kind of the content does not exist")
  }
}

function readPresentAgent(value: unknown): PresentAgent {
  const fields = readFields(value, "the agent")
  const state = AGENT_STATES.find((known) => known === fields.state)
  if (!state) throw new BrokenRuleError("the state of the agent does not exist")
  return { name: makeAgentName(readText(fields, "name", MAX_AGENT_NAME_CHARACTERS)), state }
}

function readPresentAgents(value: unknown): readonly PresentAgent[] {
  if (!Array.isArray(value) || value.length > MAX_SHOWN_AGENTS) throw new BrokenRuleError(`"agents" is no list of up to ${MAX_SHOWN_AGENTS} agents`)
  return value.map(readPresentAgent)
}

/** Read a note of the other side. Nothing in it is taken for granted. */
export function readNote(value: unknown): Note {
  const fields = readFields(value, "the note")
  switch (fields.t) {
    case "ask":
      return { t: "ask", ref: readCount(fields, "ref"), content: readContent(fields.content) }
    case "accepted":
      return { t: "accepted", ref: readCount(fields, "ref"), number: readCount(fields, "number") }
    case "declined": {
      const why = DECLINED_BECAUSE.find((reason) => reason === fields.why)
      if (!why) throw new BrokenRuleError("the reason to decline does not exist")
      return { t: "declined", ref: readCount(fields, "ref"), why }
    }
    case "added":
      return { t: "added", number: readCount(fields, "number"), content: readContent(fields.content) }
    case "file-result":
      return { t: "file-result", number: readCount(fields, "number"), complete: fields.complete === true }
    case "file-gone":
      return { t: "file-gone", number: readCount(fields, "number") }
    case "agents":
      return { t: "agents", agents: readPresentAgents(fields.agents) }
    case "window":
      return { t: "window", topic: readText(fields, "topic", MAX_TOPIC_CHARACTERS), data: fields.data }
    default:
      throw new BrokenRuleError("the type of the note does not exist")
  }
}
