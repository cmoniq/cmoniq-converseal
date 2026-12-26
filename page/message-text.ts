import { element } from "./element.js"

/*
 * Agents write Markdown. This shows the part of it that helps reading, and leaves everything else as it was written.
 *
 * Everything becomes elements and text, never markup. Links stay plain text: a click on one that
 * somebody else wrote should be a decision, not a reflex.
 */

const FENCE = /^\s*```/
const HEADING = /^#{1,6}\s+(\S.*)$/
/** The indent, the sign and the text of an entry of a list. */
const ENTRY = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/
const CONTINUED = /^\s{2,}\S/
const QUOTE = /^\s*>\s?/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const TABLE_LINE = /^\s*\|.*\|\s*$/
const TABLE_RULE = /^\s*\|(\s*:?-+:?\s*\|)+\s*$/

/** Code, a link, bold and italic. The stars of a file pattern are none of these. */
const INLINE = new RegExp(
  [
    /`([^`\n]+)`/,
    /\[([^\]\n]+)\]\(([^)\s]+)\)/,
    /(?<![\w*/])\*\*(?=[^\s*/])(.+?)(?<=[^\s/])\*\*(?![*/])/,
    /(?<![\w*/])\*(?=[^\s*/.])([^*\n]+)(?<=[^\s/])\*(?![\w*/])/,
  ].map(({ source }) => source).join("|"),
  "g",
)

/** A message can consist of thousands of signs for a quote in a quote. Further in than this, they stay text. */
const MAX_DEPTH = 8

function renderInline(text: string): Node[] {
  const nodes: Node[] = []
  let end = 0
  for (const match of text.matchAll(INLINE)) {
    if (match.index > end) nodes.push(new Text(text.slice(end, match.index)))
    const [whole, code, label, address, strong, soft] = match
    if (code !== undefined) nodes.push(element("code", {}, code))
    // The words of a link can't hide where it leads.
    else if (label !== undefined) nodes.push(new Text(label === address ? label : `${label} (${address})`))
    else if (strong !== undefined) nodes.push(element("strong", {}, ...renderInline(strong)))
    else nodes.push(element("em", {}, ...renderInline(soft!)))
    end = match.index + whole.length
  }
  if (end < text.length) nodes.push(new Text(text.slice(end)))
  return nodes
}

const cellsOf = (line: string): string[] =>
  line.trim().slice(1, -1).split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll("\\|", "|"))

function renderTable([head, , ...rows]: readonly string[]): HTMLElement {
  const renderRow = (name: "th" | "td", line: string): HTMLElement =>
    element("tr", {}, ...cellsOf(line).map((cell) => element(name, name === "th" ? { scope: "col" } : {}, ...renderInline(cell))))
  const table = element("table", { class: "lc-table" }, element("thead", {}, renderRow("th", head!)), element("tbody", {}, ...rows.map((row) => renderRow("td", row))))
  return element("div", { class: "lc-formatted-table", tabindex: "0", role: "group", "aria-label": "Table" }, table)
}

/** Code in a list stands as far in as the list. That much is not part of the code. */
function renderCode(fence: string, lines: readonly string[]): HTMLElement {
  const indent = new RegExp(`^\\s{0,${fence.search(/\S/)}}`)
  const code = lines.map((line) => line.replace(indent, "")).join("\n")
  return element("pre", { class: "lc-text-well", tabindex: "0", role: "group", "aria-label": "Code" }, element("code", {}, code))
}

/** Lines that stand further in than the first entry belong to the entry above them. */
function renderList(lines: readonly string[], depth: number): HTMLElement {
  const [, indent, sign] = ENTRY.exec(lines[0]!)!
  const start = Number.parseInt(sign!, 10)
  const list = Number.isNaN(start) ? element("ul") : element("ol", { start: String(start) })
  let isCode = false
  for (let at = 0; at < lines.length; ) {
    const first = ENTRY.exec(lines[at]!)![3]!
    const inner: string[] = []
    for (at += 1; at < lines.length; at += 1) {
      if (FENCE.test(lines[at]!)) isCode = !isCode
      const entry = isCode ? null : ENTRY.exec(lines[at]!)
      if (entry && entry[1]!.length <= indent!.length + 1) break
      inner.push(lines[at]!)
    }
    list.append(element("li", {}, ...renderInline(first), ...renderText(inner.join("\n"), depth + 1)))
  }
  return list
}

/** Show the text of a message. */
export function renderText(text: string, depth = 0): Node[] {
  if (depth > MAX_DEPTH) return text === "" ? [] : [element("p", {}, text)]
  const lines = text.split("\n")
  const nodes: Node[] = []
  let at = 0
  /** Take the lines from here on for which this holds. */
  const take = (belongs: (line: string) => boolean): string[] => {
    const start = at
    while (at < lines.length && belongs(lines[at]!)) at += 1
    return lines.slice(start, at)
  }
  /** A list goes on with its entries and with what stands further in. Code in it may contain anything. */
  const takeList = (): string[] => {
    let isCode = false
    return take((line) => {
      if (FENCE.test(line) && (isCode || CONTINUED.test(line))) isCode = !isCode
      else if (!isCode) return ENTRY.test(line) || CONTINUED.test(line)
      return true
    })
  }
  const isTable = (): boolean => TABLE_LINE.test(lines[at]!) && TABLE_RULE.test(lines[at + 1] ?? "")
  const isPlain = (line: string): boolean => line.trim() !== "" && ![FENCE, HEADING, ENTRY, QUOTE, RULE].some((kind) => kind.test(line))

  while (at < lines.length) {
    const line = lines[at]!
    const heading = HEADING.exec(line)
    if (line.trim() === "") at += 1
    else if (FENCE.test(line)) {
      at += 1
      nodes.push(renderCode(line, take((one) => !FENCE.test(one))))
      at += 1
    } else if (heading) {
      nodes.push(element("p", { class: "lc-formatted-heading", role: "heading", "aria-level": "4" }, ...renderInline(heading[1]!.trimEnd())))
      at += 1
    } else if (RULE.test(line)) {
      nodes.push(element("hr"))
      at += 1
    } else if (isTable()) nodes.push(renderTable(take((one) => TABLE_LINE.test(one))))
    else if (QUOTE.test(line)) {
      const quoted = take((one) => QUOTE.test(one)).map((one) => one.replace(QUOTE, ""))
      nodes.push(element("blockquote", {}, ...renderText(quoted.join("\n"), depth + 1)))
    } else if (ENTRY.test(line)) nodes.push(renderList(takeList(), depth))
    else {
      const start = at
      do at += 1
      while (at < lines.length && isPlain(lines[at]!) && !isTable())
      nodes.push(element("p", {}, ...renderInline(lines.slice(start, at).join("\n").trimEnd())))
    }
  }
  return nodes
}
