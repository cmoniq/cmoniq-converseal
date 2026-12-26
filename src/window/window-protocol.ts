/**
 * What the program tells its windows.
 *
 * Only types live here: the page is compiled apart from the program.
 */
import type { FileLook, Item } from "../conversation/items.js"
import type { Phase } from "../program/phase.js"
import type { ShownAgent } from "../program/shown-agent.js"

/** The limits of a conversation, so that the page names the same numbers as the program. */
export interface WindowLimits {
  readonly messageCharacters: number
  readonly fileBytes: number
  readonly agentMessagesInARow: number
}

/** A file that an agent of this computer wants to send. */
export interface WindowWaitingFile {
  readonly id: number
  readonly agent: string
  readonly name: string
  readonly size: number
  readonly look: FileLook
  /** Where the agent took it from. */
  readonly source: string
  readonly reason?: string
}

export interface WindowState {
  readonly phase: Phase
  readonly waitingFiles: readonly WindowWaitingFile[]
  readonly agentsPaused: boolean
  /** How many messages the agents may still send before the pause. */
  readonly agentMessagesLeft: number
  /** The agents of both sides that take part. */
  readonly agents: readonly ShownAgent[]
  /** Whether the friend's program says which agents are there. An older version doesn't. */
  readonly friendTellsAgents: boolean
  /** The agent programs that are installed on this computer. */
  readonly programs: readonly AgentProgram[]
  /** The Claude Code that converseal brings along by itself. */
  readonly companion: CompanionState & { readonly folder: string; readonly canReadFiles: boolean }
  /** What was looked at before the conversation. */
  readonly checks: readonly StartCheck[]
}

export type CompanionState =
  | { readonly name: "off" | "running" | "stopped" }
  | { readonly name: "problem"; readonly cause: string; readonly nextStep: string }

export type StartCheck = { readonly name: "relay" | "permissions" | "claude" } & (
  | { readonly state: "checking" | "ok" }
  | { readonly state: "problem"; readonly cause: string; readonly nextStep: string }
)

/** An agent program on this computer, as the window shows it before a conversation. */
export interface AgentProgram {
  readonly name: string
  /** It may use the tools, it doesn't have them yet, it would ask before each, it has to be started again, or the person has to add them. */
  readonly state: "ready" | "not-set-up" | "not-allowed" | "start-again" | "add-by-hand"
  /** What the person adds to the settings of a program that keeps them itself. */
  readonly textToAdd?: string
}

/** How a friend starts converseal. */
export interface StartCommand {
  readonly command: string
  /** The command works only after the friend has installed converseal from the package file. */
  readonly needsPackageFile: boolean
}

export type WindowEvent =
  /** The first event of every connection: everything the page needs to draw itself. */
  | { readonly type: "hello"; readonly limits: WindowLimits; readonly startCommand: StartCommand; readonly state: WindowState; readonly items: readonly Item[] }
  | { readonly type: "state"; readonly state: WindowState }
  /** An item is new, or something about it changed. */
  | { readonly type: "item"; readonly item: Item }
  /** The other window said something to this one. */
  | { readonly type: "window-message"; readonly topic: string; readonly data: unknown }
  /** The program ends. It is the last event. */
  | { readonly type: "stopped" }

/** Why something a person wanted to add is not in the conversation. */
export type WhyNotAdded = "empty" | "too-long" | "too-large" | "interrupted" | "over" | "paused" | "not-paused"

export type WindowOutcome = { readonly added: true; readonly number: number } | { readonly added: false; readonly why: WhyNotAdded }
