import { createHash, randomBytes, type Hash } from "node:crypto"
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, rmSync, writeSync } from "node:fs"
import { open, rm } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { MAX_FILE_BYTES } from "../limits.js"
import { detectLook } from "./detect-look.js"
import type { FileLook } from "./items.js"
import { makeSafeFileName } from "./safe-file-name.js"

/** A file that lies in the folder of the conversation. */
export interface StoredFile {
  readonly name: string
  readonly path: string
  readonly size: number
  readonly sha256: string
  readonly look: FileLook
}

/** What the other side says about a file before it sends it. */
export type AnnouncedFile = Pick<StoredFile, "name" | "size" | "sha256">

export class FileTooLargeError extends Error {
  constructor() {
    super(`the file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`)
    this.name = "FileTooLargeError"
  }
}

/** Only this user may read what a conversation brings. */
const PRIVATE_FOLDER = 0o700
const PRIVATE_FILE = 0o600

const FOLDER_NAME = /^conversation-[0-9a-f]{16}$/

/** How long converseal waits for another program to let go of a file or a folder, and the pause between two attempts. */
const LET_GO_WITHIN_MS = 3_000
const RETRY_DELETING_AFTER_MS = 200

/** What the system answers while another program holds on to a file or a folder. */
const HELD = new Set<unknown>(["EBUSY", "EPERM", "ENOTEMPTY"])

/** A file on its way from the other side. */
export class ArrivingFile {
  private readonly hash: Hash = createHash("sha256")
  private descriptor?: number
  private received = 0
  private state: "moving" | "complete" | "failed" = "moving"
  /** What the window can show of it. Known once it is complete. */
  look?: FileLook

  constructor(
    /** The name, safe to show. */
    readonly name: string,
    readonly path: string,
    private readonly announced: AnnouncedFile,
  ) {}

  /**
   * Store the next piece. The answer is `moving` until the last piece is there.
   *
   * NOTE: the piece is written synchronously. The link hands the pieces over in order and bounds
   * how many are under way; a queue of writes would undo that bound.
   */
  add(piece: Buffer): "moving" | "complete" | "failed" {
    if (this.state !== "moving") return this.state
    try {
      this.descriptor ??= openSync(this.path, "wx", PRIVATE_FILE)
      for (let written = 0; written < piece.length; ) written += writeSync(this.descriptor, piece, written)
    } catch {
      return this.stop("failed")
    }
    this.received += piece.length
    this.hash.update(piece)
    if (this.received < this.announced.size) return "moving"
    const isIntact = this.received === this.announced.size && this.hash.digest("hex") === this.announced.sha256
    if (!isIntact) return this.stop("failed")
    try {
      this.look = detectLook(this.path)
    } catch {
      // A virus scanner has taken the file away.
      return this.stop("failed")
    }
    return this.stop("complete")
  }

  /** Give the file up. What has arrived of it is deleted. */
  abandon(): void {
    if (this.state === "moving") this.stop("failed")
  }

  private stop(state: "complete" | "failed"): "complete" | "failed" {
    this.state = state
    if (this.descriptor !== undefined) closeSync(this.descriptor)
    try {
      if (state === "failed") rmSync(this.path, { force: true })
    } catch {
      // Another program holds on to it. It goes with the folder when the conversation ends.
    }
    return state
  }
}

/** The private folder of one conversation. Everything in it is deleted when the conversation ends. */
export class SessionFiles {
  private stored = 0

  private constructor(readonly folder: string) {}

  static create(parent: string): SessionFiles {
    const folder = join(parent, `conversation-${randomBytes(8).toString("hex")}`)
    mkdirSync(folder, { recursive: true, mode: PRIVATE_FOLDER })
    return new SessionFiles(folder)
  }

  /** Make room for a file that the other side announced. */
  receive(number: number, announced: AnnouncedFile): ArrivingFile {
    const name = makeSafeFileName(announced.name)
    return new ArrivingFile(name, join(this.folder, `${number}-${name}`), announced)
  }

  /**
   * Keep a copy of a file that is about to be sent.
   *
   * What the user sees before the click is what gets sent, even if the original changes.
   */
  async keep(source: AsyncIterable<Buffer>, name: string): Promise<StoredFile> {
    this.stored += 1
    const safeName = makeSafeFileName(name)
    const path = join(this.folder, `sent-${this.stored}-${safeName}`)
    const hash = createHash("sha256")
    let size = 0
    const file = await open(path, "wx", PRIVATE_FILE)
    try {
      for await (const piece of source) {
        size += piece.length
        if (size > MAX_FILE_BYTES) throw new FileTooLargeError()
        hash.update(piece)
        await file.appendFile(piece)
      }
    } catch (error) {
      await file.close()
      await rm(path, { force: true })
      throw error
    }
    await file.close()
    return { name: safeName, path, size, sha256: hash.digest("hex"), look: detectLook(path) }
  }

  /** Delete everything. It fails when another program holds on to a file for more than a few seconds. */
  delete(): Promise<void> {
    return deleteFolder(this.folder)
  }
}

/**
 * Delete a folder, even if another program lets go of it only a moment later.
 *
 * NOTE: `rm` could try again by itself with `maxRetries`. But it counts for every file and once more
 * for every folder around it, so a single file that stays open would keep the person waiting for 21 seconds.
 */
async function deleteFolder(folder: string): Promise<void> {
  const giveUpAt = Date.now() + LET_GO_WITHIN_MS
  for (;;) {
    try {
      await rm(folder, { recursive: true, force: true })
      return
    } catch (error) {
      if (!HELD.has((error as NodeJS.ErrnoException).code) || Date.now() >= giveUpAt) throw error
    }
    await sleep(RETRY_DELETING_AFTER_MS)
  }
}

/** What became of the folders that earlier conversations had left behind. */
export interface Leftovers {
  readonly deleted: number
  /** Another program still has a file of these open. */
  readonly kept: number
}

/** Delete what is left of conversations that ended with a crash, or while a file of theirs was open. */
export async function deleteLeftoverFiles(parent: string): Promise<Leftovers> {
  if (!existsSync(parent)) return { deleted: 0, kept: 0 }
  const folders = readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory() && FOLDER_NAME.test(entry.name))
  const results = await Promise.allSettled(folders.map(({ name }) => deleteFolder(join(parent, name))))
  const deleted = results.filter(({ status }) => status === "fulfilled").length
  return { deleted, kept: results.length - deleted }
}
