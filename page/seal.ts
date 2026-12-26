import type { Phase } from "../src/program/phase.js"
import { byId } from "./element.js"

type Mood = "awake" | "looking" | "happy" | "worried" | "asleep"

/** How long the seal is happy about a new connection. */
const HAPPY_MS = 2_600

/** The figure of the logo. Its face shows how the connection is doing, at every place where it is drawn. */
export class Seal {
  private readonly figures: SVGElement[] = []
  private phase?: Phase["name"]
  private calmDown?: number

  constructor() {
    const { content } = byId<HTMLTemplateElement>("seal")
    for (const place of document.querySelectorAll<HTMLElement>("[data-seal]")) {
      const figure = content.firstElementChild!.cloneNode(true) as SVGElement
      figure.dataset.mood = place.dataset.seal || "awake"
      place.append(figure)
      if (!place.dataset.seal) this.figures.push(figure)
    }
  }

  show(phase: Phase): void {
    const isNew = phase.name === "open" && this.phase !== undefined && this.phase !== "open"
    this.phase = phase.name
    clearTimeout(this.calmDown)
    if (phase.name === "open" && phase.interrupted) this.wear("worried")
    else if (isNew) {
      this.wear("happy")
      this.calmDown = setTimeout(() => this.wear("awake"), HAPPY_MS)
    } else this.wear(phase.name === "waiting" || phase.name === "connecting" ? "looking" : "awake")
  }

  private wear(mood: Mood): void {
    for (const figure of this.figures) figure.dataset.mood = mood
  }
}
