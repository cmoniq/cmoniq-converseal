import type { WindowLimits, WindowOutcome } from "../src/window/window-protocol.js"
import { button, byId, element } from "./element.js"
import type { ProgramClient } from "./program-client.js"
import { describeCharacters, describeSize, describeWhyNot } from "./words.js"

/** From this share of the limit on, the person sees how many characters are left. */
const SHOW_COUNT_FROM = 0.8

/** Where the person writes, and collects files until the click on "Send". */
export class Composer {
  private readonly form = byId<HTMLFormElement>("composer")
  private readonly text = byId<HTMLTextAreaElement>("text")
  private readonly tray = byId("tray")
  private readonly send = byId<HTMLButtonElement>("send")
  private readonly hint = byId("hint")
  private files: File[] = []
  private isSending = false
  private isInterrupted = false

  constructor(
    private readonly client: ProgramClient,
    private readonly limits: WindowLimits,
    private readonly onProblem: (problem: string) => void,
  ) {
    this.form.addEventListener("submit", (event) => {
      event.preventDefault()
      void this.sendAll()
    })
    this.text.addEventListener("input", () => this.refresh())
    this.text.addEventListener("keydown", (event) => {
      // Enter also ends the choice of a character in Japanese or Chinese. It must not send then.
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
      event.preventDefault()
      this.form.requestSubmit()
    })
    const input = byId<HTMLInputElement>("file-input")
    byId("attach").addEventListener("click", () => input.click())
    input.addEventListener("change", () => {
      this.addFiles(input.files)
      input.value = ""
    })
    this.text.addEventListener("paste", (event) => {
      if (!event.clipboardData?.files.length) return
      event.preventDefault()
      this.addFiles(event.clipboardData.files)
    })
    this.form.addEventListener("click", (event) => {
      if (event.target === this.form) this.text.focus()
    })
    this.acceptDrops(byId("stage"))
    this.refresh()
  }

  setInterrupted(isInterrupted: boolean): void {
    this.isInterrupted = isInterrupted
    this.refresh()
  }

  /** Forget everything: the conversation is over. */
  clear(): void {
    this.text.value = ""
    this.files = []
    this.refresh()
  }

  private acceptDrops(place: HTMLElement): void {
    const isOpen = (): boolean => !this.form.closest("section")!.hidden
    const mark = (isOver: boolean): void => void place.toggleAttribute("data-drop", isOver)
    // Without this, a file that misses the page would replace it.
    for (const name of ["dragover", "drop"]) window.addEventListener(name, (event) => event.preventDefault())
    place.addEventListener("dragover", () => mark(isOpen()))
    place.addEventListener("dragleave", (event) => {
      if (!place.contains(event.relatedTarget as Node | null)) mark(false)
    })
    place.addEventListener("drop", (event) => {
      mark(false)
      if (isOpen()) this.addFiles(event.dataTransfer?.files ?? null)
    })
  }

  private addFiles(added: FileList | null): void {
    for (const file of added ?? []) {
      if (file.size > this.limits.fileBytes) {
        this.onProblem(`${file.name} has ${describeSize(file.size)}. ${describeWhyNot("too-large", this.limits)}`)
      } else this.files.push(file)
    }
    this.refresh()
    this.text.focus()
  }

  /** Chrome and Edge fit the field to its text by themselves. Firefox doesn't know `field-sizing` yet. */
  private fitHeight(): void {
    if (CSS.supports("field-sizing", "content")) return
    this.text.style.height = "auto"
    this.text.style.height = `${this.text.scrollHeight}px`
  }

  private refresh(): void {
    this.fitHeight()
    const { messageCharacters } = this.limits
    const length = this.text.value.length
    const isTooLong = length > messageCharacters
    this.tray.replaceChildren(...this.files.map((file) => this.renderChip(file)))
    this.tray.hidden = this.files.length === 0
    const isEmpty = this.text.value.trim() === "" && this.files.length === 0
    this.send.disabled = isEmpty || isTooLong || this.isSending || this.isInterrupted
    this.hint.classList.toggle("is-problem", isTooLong)
    if (this.isInterrupted) this.hint.textContent = "Reconnecting. What you write stays here."
    else if (isTooLong) this.hint.textContent = `${describeCharacters(length - messageCharacters)} too many. Send a longer text as a file.`
    else if (length >= messageCharacters * SHOW_COUNT_FROM) this.hint.textContent = `${describeCharacters(messageCharacters - length)} left`
    else this.hint.textContent = ""
  }

  private renderChip(file: File): HTMLElement {
    const remove = button("Remove", () => {
      this.files = this.files.filter((other) => other !== file)
      this.refresh()
      this.text.focus()
    })
    remove.setAttribute("aria-label", `Remove ${file.name}`)
    return element("li", { class: "lc-item-chip" }, element("span", { class: "lc-item-chip-name" }, file.name), element("span", { class: "lc-small-print" }, describeSize(file.size)), remove)
  }

  /** Send the text and then the files. What could not be sent stays here. */
  private async sendAll(): Promise<void> {
    if (this.send.disabled) return
    this.isSending = true
    this.refresh()
    try {
      const text = this.text.value
      if (text.trim() !== "" && this.report(await this.client.ask<WindowOutcome>("/api/say", { text }))) {
        // The person may have gone on writing while the message was under way.
        this.text.value = this.text.value.startsWith(text) ? this.text.value.slice(text.length) : this.text.value
      }
      for (const file of [...this.files]) {
        if (!this.report(await this.client.sendFile(file))) break
        this.files = this.files.filter((other) => other !== file)
        this.refresh()
      }
    } catch (error) {
      this.onProblem((error as Error).message)
    }
    this.isSending = false
    this.refresh()
  }

  private report(outcome: WindowOutcome): boolean {
    if (!outcome.added) this.onProblem(describeWhyNot(outcome.why, this.limits))
    return outcome.added
  }
}
