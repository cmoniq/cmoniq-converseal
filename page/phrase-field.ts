import { button, byId, element } from "./element.js"
import { findPhrase, isPhraseWord, PHRASE_WORDS } from "../src/invitation.js"
import { PHRASE_WORD_LIST } from "../src/phrase-words.js"
import { findNearest } from "../src/refusal.js"

/**
 * Six fields, one for each word.
 *
 * No word of the list is the beginning of another one, so a complete word leads on to the next
 * field by itself. A pasted message fills all of them.
 */
export class PhraseField {
  private readonly fields: HTMLInputElement[]
  private readonly problem = byId("problem")

  constructor(place: HTMLElement, private readonly onChange: (isComplete: boolean) => void) {
    this.fields = Array.from({ length: PHRASE_WORDS }, (_, at) => this.createField(at))
    place.append(...this.fields.map((field) => element("li", {}, field)))
    // The person doesn't have to click into a field first.
    document.addEventListener("paste", (event) => {
      const words = place.checkVisibility() ? findPhrase(event.clipboardData?.getData("text") ?? "") : undefined
      if (!words) return
      event.preventDefault()
      this.fill(words)
    })
  }

  get value(): string {
    return this.fields.map(({ value }) => value).join(" ")
  }

  clear(): void {
    this.fill([])
    this.showProblem()
  }

  /** Say what is wrong with the words, if anything is. */
  showProblem(problem?: string): void {
    this.problem.hidden = problem === undefined
    this.problem.replaceChildren(problem ?? "")
  }

  private createField(at: number): HTMLInputElement {
    const field = element("input", { type: "text", "aria-label": `Word ${at + 1} of ${PHRASE_WORDS}`, autocapitalize: "none", spellcheck: "false", autocomplete: "off", maxlength: "20" })
    field.addEventListener("input", () => {
      field.value = field.value.toLowerCase().replace(/[^a-z]/g, "")
      this.check()
      if (isPhraseWord(field.value)) this.fields[at + 1]?.focus()
    })
    field.addEventListener("keydown", (event) => {
      if (event.key === "Backspace" && field.value === "") this.fields[at - 1]?.focus()
      else if ([" ", ",", "-"].includes(event.key) && field.value !== "") this.fields[at + 1]?.focus()
      else return
      event.preventDefault()
    })
    field.addEventListener("blur", () => this.check(true))
    return field
  }

  private fill(words: readonly string[]): void {
    for (const [at, field] of this.fields.entries()) field.value = words[at] ?? ""
    this.check(words.length > 0)
  }

  /** Mark every word that converseal doesn't use, and offer the one that was probably meant. */
  private check(isFinished = false): void {
    const wrong = this.fields.filter(({ value }) => value !== "" && !isPhraseWord(value))
    for (const field of this.fields) {
      field.setAttribute("aria-invalid", String(isFinished && wrong.includes(field)))
      field.classList.toggle("is-right", isPhraseWord(field.value))
    }
    if (wrong.length === 0) this.showProblem()
    else if (isFinished) this.offerNearest(wrong[0]!)
    this.onChange(wrong.length === 0 && this.fields.every(({ value }) => value !== ""))
  }

  private offerNearest(field: HTMLInputElement): void {
    const problem = `converseal doesn't use the word "${field.value}". `
    // A click on the suggestion takes the focus from a field first. The button has to survive that.
    if (!this.problem.hidden && this.problem.firstChild?.textContent === problem) return
    this.showProblem(problem)
    const nearest = findNearest(field.value, PHRASE_WORD_LIST)
    if (nearest === undefined) return
    const take = button(`Use "${nearest}"`, () => {
      field.value = nearest
      this.check(true)
      ;(this.fields.find(({ value }) => value === "") ?? byId("connect")).focus()
    })
    this.problem.append(take)
  }
}
