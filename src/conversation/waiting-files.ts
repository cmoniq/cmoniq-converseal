import { createReadStream, realpathSync, statSync } from "node:fs"
import { basename, isAbsolute } from "node:path"
import { MAX_FILE_BYTES, MAX_WAITING_FILES } from "../limits.js"
import { describeError, Refusal } from "../refusal.js"
import type { Agent } from "./items.js"
import { FileTooLargeError, type SessionFiles, type StoredFile } from "./session-files.js"

/** A file that an agent wants to send. It goes nowhere until the user of that agent agrees. */
export interface WaitingFile {
  readonly id: number
  readonly agent: Agent
  readonly file: StoredFile
  /** Where the agent took the file from, with every link resolved. */
  readonly source: string
  /** Why the agent wants to send it, in the agent's words. */
  readonly reason?: string
}

/** The longest reason an agent may give. */
export const MAX_REASON_CHARACTERS = 300

function refuseFile(cause: string, wayOut: string): Refusal {
  return new Refusal({ verdict: "REFUSED: the file was not offered.", cause: [cause], wayOut })
}

/** Check that a path leads to an ordinary file of an allowed size, and resolve its links. */
function resolveSource(path: string): string {
  if (!isAbsolute(path)) throw refuseFile(`"${path}" is not a full path.`, "name the file with its full path.")
  let source: string
  try {
    source = realpathSync(path)
  } catch (error) {
    throw refuseFile(`"${path}" can't be read: ${describeError(error)}`, "check the path.")
  }
  const stats = statSync(source)
  if (!stats.isFile()) throw refuseFile(`"${source}" is not a file.`, "pack a folder into an archive and offer that.")
  if (stats.size > MAX_FILE_BYTES) throw tooLarge(source)
  return source
}

function tooLarge(source: string): Refusal {
  const limit = `${MAX_FILE_BYTES / 1024 / 1024} MB`
  return refuseFile(`"${source}" is larger than ${limit}.`, `offer the relevant part, or an archive below ${limit}.`)
}

/** The files that wait for the click of the user on this computer. */
export class WaitingFiles {
  private readonly waiting = new Map<number, WaitingFile>()
  private lastId = 0
  private beingCopied = 0

  constructor(
    private readonly files: Pick<SessionFiles, "keep">,
    private readonly onChange: () => void,
  ) {}

  list(): readonly WaitingFile[] {
    return [...this.waiting.values()]
  }

  /** Copy a file of an agent and let it wait. Throws a refusal the agent can act on. */
  async offer(agent: Agent, path: string, reason?: string): Promise<WaitingFile> {
    if (this.waiting.size + this.beingCopied >= MAX_WAITING_FILES) {
      throw refuseFile(
        `${MAX_WAITING_FILES} files already wait for the click of your user.`,
        "wait until your user has answered those, with wait_for_message.",
      )
    }
    const source = resolveSource(path)
    this.beingCopied += 1
    try {
      const file = await this.files.keep(createReadStream(source), basename(path))
      this.lastId += 1
      const waiting = { id: this.lastId, agent, file, source, ...(reason ? { reason: reason.slice(0, MAX_REASON_CHARACTERS) } : {}) }
      this.waiting.set(waiting.id, waiting)
      this.onChange()
      return waiting
    } catch (error) {
      throw error instanceof FileTooLargeError ? tooLarge(source) : refuseFile(`"${source}" can't be read: ${describeError(error)}`, "check the path.")
    } finally {
      this.beingCopied -= 1
    }
  }

  /** Take a file off the list, because the user has answered. */
  take(id: number): WaitingFile | undefined {
    const waiting = this.waiting.get(id)
    if (this.waiting.delete(id)) this.onChange()
    return waiting
  }

  /** Let a file wait again, because it could not be sent. */
  putBack(waiting: WaitingFile): void {
    this.waiting.set(waiting.id, waiting)
    this.onChange()
  }
}
