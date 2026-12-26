import type { Item } from "../src/conversation/items.js"
import { element } from "./element.js"
import { describeAuthor, describeSize } from "./words.js"

const two = (value: number): string => String(value).padStart(2, "0")
const dayOf = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
const timeOf = (date: Date): string => `${two(date.getHours())}:${two(date.getMinutes())}`

/** The conversation as one Markdown text. Files are named, and their content stays out. */
export function writeTalk(items: readonly Item[]): string {
  const parts = items.map((item) => {
    const { name, role } = describeAuthor(item.author)
    const who = role ? `${name} (${role})` : name
    if (item.kind === "go-on") return `*${who} let the agents go on.*`
    const said = item.kind === "message" ? item.text : `File: ${item.file.name}, ${describeSize(item.file.size)}`
    return `## ${timeOf(new Date(item.at))} ${who}\n\n${said}`
  })
  return `# Conversation of ${dayOf(new Date(items[0]!.at))}\n\n${parts.join("\n\n")}\n`
}

/** Hand the text to the browser, which puts it where its downloads go. */
export function saveTalk(items: readonly Item[]): string {
  const start = new Date(items[0]!.at)
  const name = `converseal-${dayOf(start)}-${timeOf(start).replace(":", "")}.md`
  const address = URL.createObjectURL(new Blob([writeTalk(items)], { type: "text/markdown" }))
  element("a", { href: address, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
  return name
}
