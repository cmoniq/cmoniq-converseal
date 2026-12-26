/** What the window can show of a file. Everything else can only be saved. */
export type FileLook = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "text/plain" | "other"

/** The two sides of a conversation, seen from this computer. */
export type Side = "mine" | "friend"

/** An agent that is connected to this computer's side. */
export interface Agent {
  /** Different for every running agent, also when two of them are the same program. */
  readonly id: string
  /** The name a person reads, such as "Claude Code". */
  readonly name: string
}

/** Who wrote something: a person, or an agent working for that person. */
export interface Author {
  readonly side: Side
  /** The name of the agent. Absent when the person wrote it. */
  readonly agent?: string
  /** Which agent of this computer it was. The other side is never told. */
  readonly agentId?: string
}

/** A file in the conversation. */
export interface SharedFile {
  readonly name: string
  readonly size: number
  /** `moving` until the other side has it, `failed` when it could not be stored. */
  state: "moving" | "complete" | "failed"
  movedBytes: number
  /** Where the file lies on this computer. A file of the friend has a path once it is complete. */
  path?: string
  /** What the window can show of it. Known as soon as there is a path. */
  look?: FileLook
}

interface ItemBase {
  /** Counts from 1 and is the same on both sides, so that "see 12" means the same to everybody. */
  readonly number: number
  /** When it was added on this computer, in milliseconds. */
  readonly at: number
  readonly author: Author
}

export interface MessageItem extends ItemBase {
  readonly kind: "message"
  readonly text: string
}

export interface FileItem extends ItemBase {
  readonly kind: "file"
  readonly file: SharedFile
}

/** A person let the agents go on after the pause. */
export interface GoOnItem extends ItemBase {
  readonly kind: "go-on"
}

export type Item = MessageItem | FileItem | GoOnItem
