/** The largest edit distance at which a word still counts as a typing mistake of another. */
const MAX_TYPING_DISTANCE = 2

/** The parts of a refusal: what did not happen, why, and what to do instead. */
export interface RefusalParts {
  /** The first line, beginning with `REFUSED:` (a rule said no) or `ERROR:` (something broke). */
  readonly verdict: string
  /** The cause with the actual values, one line each. */
  readonly cause: readonly string[]
  /** What the reader does next. */
  readonly wayOut: string
}

/** An error whose message a person or an agent can act on without looking anything up. */
export class Refusal extends Error {
  constructor(private readonly parts: RefusalParts) {
    super([parts.verdict, ...parts.cause.map((line) => `  ${line}`), `  Way out: ${parts.wayOut}`].join("\n"))
    this.name = "Refusal"
  }

  /** The same in plain sentences, for the window. */
  toSentences(): string {
    const { cause, wayOut } = this.parts
    return [...cause, wayOut.slice(0, 1).toUpperCase() + wayOut.slice(1)].join(" ")
  }
}

/** The text of anything that was thrown. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * What the log may say about an error.
 *
 * The messages of the system contain paths, and so the names of files. Its codes, such as
 * `ENOSPC`, say what went wrong without them.
 */
export function describeForLog(error: unknown): string {
  const code = error instanceof Error && "code" in error ? error.code : undefined
  return typeof code === "string" ? code : describeError(error)
}

/** The number of letters that have to change to turn one word into the other. */
function countTypingDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, column) => column)
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= right.length; column += 1) {
      const replaced = previous[column - 1]! + (left[row - 1] === right[column - 1] ? 0 : 1)
      current.push(Math.min(replaced, previous[column]! + 1, current[column - 1]! + 1))
    }
    previous = current
  }
  return previous[right.length]!
}

/** The candidate the reader most likely meant, or nothing when none is close. */
export function findNearest(received: string, candidates: readonly string[]): string | undefined {
  let nearest: string | undefined
  let nearestDistance = MAX_TYPING_DISTANCE + 1
  for (const candidate of candidates) {
    const distance = countTypingDistance(received, candidate)
    if (distance < nearestDistance) {
      nearest = candidate
      nearestDistance = distance
    }
  }
  return nearest
}
