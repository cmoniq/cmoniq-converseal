/** The longest name that is kept. A path on Windows may have 260 characters in all. */
const MAX_NAME_CHARACTERS = 120

/** The longest ending that survives the shortening of a name. */
const MAX_ENDING_CHARACTERS = 12

/**
 * What no file name of any system may contain, and the invisible characters that make a name
 * read differently from what it is: with U+202E, `photo\u202Egpj.exe` looks like `photoexe.jpg`.
 */
const NOT_IN_A_NAME = /[<>:"/\\|?*\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g

const NAME_WITHOUT_NAME = "file"

/** A file name that is safe to show and to use on every system. It never contains a folder. */
export function makeSafeFileName(name: string): string {
  const last = name.split(/[\\/]/).at(-1)!
  const clean = last.normalize("NFC").replace(NOT_IN_A_NAME, "_").replace(/[. ]+$/, "").trimStart()
  if (clean.length === 0) return NAME_WITHOUT_NAME
  if (clean.length <= MAX_NAME_CHARACTERS) return clean
  const dot = clean.lastIndexOf(".")
  const ending = dot > 0 && clean.length - dot <= MAX_ENDING_CHARACTERS ? clean.slice(dot) : ""
  return clean.slice(0, MAX_NAME_CHARACTERS - ending.length) + ending
}
