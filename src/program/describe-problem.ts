import { OtherVersionError } from "../link/open-channel.js"
import { RelayError } from "../link/relay-socket.js"
import type { LinkEnd } from "../link/steady-link.js"
import { Refusal } from "../refusal.js"

const END_IN_WORDS: Readonly<Record<LinkEnd, string>> = {
  "you-ended": "You ended the conversation.",
  "friend-ended": "Your friend ended the conversation.",
  lost: "The connection broke and did not come back.",
  "broken-rules": "The conversation was stopped: the other side sent something that converseal does not allow.",
}

export function describeEnd(reason: LinkEnd): string {
  return END_IN_WORDS[reason]
}

/** Tell a person why no conversation came about, and what to do now. */
export function describeProblem(error: unknown, relay: URL): string {
  if (error instanceof Refusal) return error.toSentences()
  if (error instanceof OtherVersionError) {
    return "You and your friend use different versions of converseal. Install the newest one on both computers."
  }
  if (error instanceof RelayError) {
    switch (error.trouble) {
      case "unreachable":
        return `The relay ${relay.host} can't be reached. Check your internet connection and try again.`
      case "nobody-waiting":
        return "Nobody is waiting with this phrase. Every phrase works only once, so ask your friend for a new one."
      case "taken":
        return "Somebody has already used this phrase. Ask your friend to stop and to start again with a new one."
      case "too-many-joins":
        return "There were too many attempts from your network. Wait a minute and try again."
      case "lost":
        break
    }
  }
  return "The connection broke while it was being set up. Try again."
}
