import { closeSync, openSync, readSync } from "node:fs"
import type { FileLook } from "./items.js"

/** Enough to recognize a file, and to tell text from anything else. */
const HEAD_BYTES = 4_096

const SIGNATURES: readonly { readonly look: FileLook; readonly at: number; readonly bytes: Buffer }[] = [
  { look: "image/png", at: 0, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { look: "image/jpeg", at: 0, bytes: Buffer.from([0xff, 0xd8, 0xff]) },
  { look: "image/gif", at: 0, bytes: Buffer.from("GIF8") },
  { look: "image/webp", at: 8, bytes: Buffer.from("WEBP") },
]

/** Read the beginning of a file. */
export function readHead(path: string, bytes = HEAD_BYTES): Buffer {
  const head = Buffer.alloc(bytes)
  const file = openSync(path, "r")
  try {
    return head.subarray(0, readSync(file, head, 0, bytes, 0))
  } finally {
    closeSync(file)
  }
}

/** The text of a head, or nothing when it isn't text. A character cut in half at the end is dropped. */
export function readHeadAsText(head: Buffer): string | undefined {
  if (head.includes(0)) return undefined
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(head, { stream: true })
  } catch {
    return undefined
  }
}

/** Tell from its content what a file is. Its name is a claim of the sender and proves nothing. */
export function detectLook(path: string): FileLook {
  const head = readHead(path)
  const known = SIGNATURES.find(({ at, bytes }) => head.subarray(at, at + bytes.length).equals(bytes))
  if (known) return known.look
  return readHeadAsText(head) === undefined ? "other" : "text/plain"
}
