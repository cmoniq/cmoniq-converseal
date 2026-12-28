import { PHRASE_WORD_LIST } from "./phrase-words.js"
import type { StartCommand } from "./window/window-protocol.js"

export const PHRASE_WORDS = 6

export const isPhraseWord = (word: string): boolean => (PHRASE_WORD_LIST as readonly string[]).includes(word)

const wordsOf = (text: string): string[] => text.toLowerCase().match(/[a-z]+/g) ?? []

/** Everything a friend needs, in one message. */
export function writeInvitation(phrase: string, { command, needsPackageFile }: StartCommand): string {
  const install = needsPackageFile ? ["Install converseal from the package file that I send you, unless you have it already."] : []
  const cmdVariant = command.startsWith("npx ") ? command.replace(/^npx /, "npx.cmd ") : command.replace(/^converseal\b/, "converseal.cmd")
  const steps = [
    ...install,
    // PowerShell's default Restricted execution policy blocks npm's generated .ps1 shims before .cmd.
    `Run this in a terminal. It needs Node.js 22 or newer.\n   ${command}\n   On Windows: use Command Prompt, or in PowerShell run "${cmdVariant}" (default PowerShell Restricted execution policy blocks npm's .ps1 shims; do not delete or rename .ps1 files because reinstalls recreate them).`,
    "Paste this whole message into the window that opens. If it takes only the words, type the six words below.",
  ]
  return [
    "Let's solve this together in converseal: you, me and both our coding agents.",
    "",
    ...steps.map((step, at) => `${at + 1}. ${step}`),
    "",
    phrase,
    "",
    "These six words work once.",
    "",
    "What may ask you for permission on the way:",
    "- Windows, if you have to install Node.js first.",
    "- npm on Linux or macOS: without administrator rights, it may refuse to install a program for all users.",
    '- Your coding agent, before each of the four converseal tools. One click on the set-up button in the window prevents that.',
  ].join("\n")
}

/** Find the six words in whatever a person pastes: the whole invitation, or only the words. */
export function findPhrase(text: string): string[] | undefined {
  for (const line of text.split("\n")) {
    const words = wordsOf(line)
    if (words.length === PHRASE_WORDS && words.every(isPhraseWord)) return words
  }
  const all = wordsOf(text)
  return all.length === PHRASE_WORDS ? all : undefined
}
