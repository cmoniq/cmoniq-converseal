/**
 * Read JSON that came from outside this program.
 *
 * The error of `JSON.parse` quotes the text, and errors end up in the log. This one doesn't.
 */
export function parseForeignJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new Error("the text is no JSON")
  }
}
