import { randomInt, scrypt } from "node:crypto"
import { PHRASE_WORDS } from "./limits.js"
import { PHRASE_WORD_LIST } from "./phrase-words.js"
import { findNearest, Refusal } from "./refusal.js"

/**
 * What two programs need to meet: the room of the relay and the key of the sealed connection.
 *
 * The relay sees the room and never the key.
 */
export interface RoomSecrets {
  /** The name of the room: 32 hexadecimal digits. */
  readonly room: string
  /** The key both sides prove to know: 32 bytes. */
  readonly key: Buffer
}

export const ROOM_BYTES = 16
export const KEY_BYTES = 32

/**
 * The cost of turning a phrase into its secrets: about 0.1 seconds and 32 MB of memory.
 *
 * The relay knows the room and could try phrases until one leads to it. Six words leave
 * 2^62 phrases, and every single try costs this much.
 */
const SCRYPT_COST = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const
const SCRYPT_SALT = "converseal phrase, version 1"

/** Make up a new phrase of random words. */
export function createPhrase(): string {
  return Array.from({ length: PHRASE_WORDS }, () => PHRASE_WORD_LIST[randomInt(PHRASE_WORD_LIST.length)]!).join(" ")
}

/**
 * Read a phrase the way a person passes it on.
 *
 * Capital letters, hyphens, commas and line breaks do not matter. A word that is not in the
 * list is named together with the word the person most likely meant.
 */
export function readPhrase(input: string): string {
  const words = input.toLowerCase().match(/[a-z]+/g) ?? []
  const unknown = words.find((word) => !PHRASE_WORD_LIST.includes(word))
  if (unknown !== undefined) {
    const nearest = findNearest(unknown, PHRASE_WORD_LIST)
    throw new Refusal({
      verdict: "REFUSED: this phrase can't be right.",
      cause: [
        `"${unknown}" is not a word that converseal uses.`,
        ...(nearest === undefined ? [] : [`Did you mean "${nearest}"?`]),
      ],
      wayOut: "compare the words with the ones your friend sent you.",
    })
  }
  if (words.length !== PHRASE_WORDS) {
    throw new Refusal({
      verdict: "REFUSED: this phrase can't be right.",
      cause: [`A phrase has ${PHRASE_WORDS} words, and you entered ${words.length}.`],
      wayOut: "copy the whole phrase your friend sent you.",
    })
  }
  return words.join(" ")
}

/** Turn a phrase into the room and the key it stands for. */
export function derivePhraseSecrets(phrase: string): Promise<RoomSecrets> {
  return new Promise((resolve, reject) => {
    scrypt(phrase, SCRYPT_SALT, ROOM_BYTES + KEY_BYTES, SCRYPT_COST, (error, derived) => {
      if (error) reject(error)
      else resolve(splitSecrets(derived))
    })
  })
}

/** Cut derived bytes into the room and the key. */
export function splitSecrets(derived: Buffer): RoomSecrets {
  return {
    room: derived.subarray(0, ROOM_BYTES).toString("hex"),
    key: Buffer.from(derived.subarray(ROOM_BYTES, ROOM_BYTES + KEY_BYTES)),
  }
}
