import type { FileLook } from "../src/conversation/items.js"
import { button, byId, element } from "./element.js"
import type { FileSource, ProgramClient } from "./program-client.js"
import { describeSize } from "./words.js"

/** How much of a text the small preview reads, and how much the viewer shows. */
const PREVIEW_BYTES = 2 * 1024
const VIEWER_BYTES = 256 * 1024

/** How long the browser gets to start saving a file before its address is taken back. */
const RELEASE_AFTER_MS = 60_000

export interface ShownFile {
  readonly name: string
  readonly size: number
  readonly look: FileLook
  readonly source: FileSource
}

const isImage = (look: FileLook): boolean => look.startsWith("image/")

/** Create a canonical `.lc-loading` replacement indicator while reading files asynchronously. */
function makeLoadingIndicator(label: string, inline = false): HTMLElement {
  return element(
    "div",
    { class: inline ? "lc-loading is-inline" : "lc-loading", role: "status", "aria-live": "polite" },
    element("span", { class: "lc-loading-icon", "aria-hidden": "true" }),
    element("span", { class: "lc-loading-label" }, label),
  )
}

/** Shows files in the page. It keeps no more of them than what is on the screen. */
export class FileView {
  private readonly shownImages = new Set<string>()
  private openSeq = 0

  constructor(
    private readonly client: ProgramClient,
    private readonly onProblem: (problem: string) => void,
  ) {}

  /** A first look at a file: the picture, or the beginning of the text. */
  renderPreview(file: ShownFile): HTMLElement | undefined {
    if (isImage(file.look)) {
      const image = element("img", { alt: `Preview of ${file.name}` })
      const frame = element("button", { type: "button", class: "lc-file-picture", "aria-label": `Open ${file.name}` }, image)
      frame.addEventListener("click", () => this.open(file))
      void this.loadImage(file, image)
      return frame
    }
    if (file.look === "text/plain" && file.size > 0) {
      const text = element("pre", { class: "lc-text-well is-excerpt", role: "group", "aria-label": `Beginning of ${file.name}` })
      void this.attempt(async () => {
        text.textContent = await (await this.client.readFile(file.source, PREVIEW_BYTES)).text()
      })
      return text
    }
    return undefined
  }

  /** The buttons that fit a file. */
  renderButtons(file: ShownFile, canSave: boolean): HTMLElement[] {
    const buttons: HTMLElement[] = []
    if (file.look !== "other") buttons.push(button("Open", () => this.open(file)))
    if (canSave) buttons.push(button("Save", () => this.save(file)))
    return buttons
  }

  /** Forget every file: the conversation is over. */
  clear(): void {
    for (const address of this.shownImages) URL.revokeObjectURL(address)
    this.shownImages.clear()
    const viewer = byId<HTMLDialogElement>("viewer")
    viewer.close()
    byId("viewer-body").replaceChildren()
  }

  private open(file: ShownFile): void {
    const seq = ++this.openSeq
    const body = byId("viewer-body")
    // The open dialog covers everything else, so a problem belongs inside it.
    const showInside = (problem: string): void => {
      if (seq !== this.openSeq) return
      body.removeAttribute("aria-busy")
      body.replaceChildren(element("p", {}, problem))
    }
    byId("viewer-title").textContent = file.name
    body.setAttribute("aria-busy", "true")
    body.replaceChildren(makeLoadingIndicator(`Loading ${file.name}…`))
    byId<HTMLDialogElement>("viewer").showModal()
    if (isImage(file.look)) {
      const image = element("img", { class: "viewer-image", alt: file.name })
      void this.attempt(async () => {
        const content = await this.client.readFile(file.source)
        if (seq !== this.openSeq) return
        const address = URL.createObjectURL(new Blob([content], { type: file.look }))
        this.shownImages.add(address)
        image.src = address
        body.removeAttribute("aria-busy")
        body.replaceChildren(image)
      }, showInside)
      return
    }
    void this.attempt(async () => {
      const text = await (await this.client.readFile(file.source, VIEWER_BYTES)).text()
      if (seq !== this.openSeq) return
      body.removeAttribute("aria-busy")
      body.replaceChildren()
      if (file.size > VIEWER_BYTES) {
        body.append(element("p", { class: "lc-small-print" }, `This is the beginning: ${describeSize(VIEWER_BYTES)} of ${describeSize(file.size)}.`))
      }
      body.append(element("pre", { class: "lc-text-well", tabindex: "0", role: "group", "aria-label": file.name }, text))
    }, showInside)
  }

  /** Hand a file to the browser, as a click on a link does. */
  private save(file: ShownFile): void {
    void this.attempt(async () => {
      const address = URL.createObjectURL(await this.client.readFile(file.source))
      element("a", { href: address, download: file.name }).click()
      setTimeout(() => URL.revokeObjectURL(address), RELEASE_AFTER_MS)
    })
  }

  private async loadImage(file: ShownFile, image: HTMLImageElement, onProblem = this.onProblem): Promise<void> {
    await this.attempt(async () => {
      const content = await this.client.readFile(file.source)
      const address = URL.createObjectURL(new Blob([content], { type: file.look }))
      this.shownImages.add(address)
      image.src = address
    }, onProblem)
  }

  private async attempt(action: () => Promise<void>, onProblem = this.onProblem): Promise<void> {
    try {
      await action()
    } catch (error) {
      onProblem((error as Error).message)
    }
  }
}
