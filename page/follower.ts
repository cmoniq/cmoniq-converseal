import { element } from "./element.js"

/** So close to its end, a list counts as read to the end. */
const NEAR_THE_END_PX = 48

/** A scrolling list that follows its end, unless the person is reading further up. */
export class Follower {
  private isAtEnd = true

  constructor(
    private readonly box: HTMLElement,
    private readonly toNewest: HTMLButtonElement,
  ) {
    // Only scrolling leaves the end. A picture that has loaded or a new question makes the list longer, and that must not count.
    box.addEventListener("scroll", () => this.look(), { passive: true })
    const keepEnd = new ResizeObserver(() => {
      if (this.isAtEnd) this.showEnd()
    })
    keepEnd.observe(box)
    keepEnd.observe(box.firstElementChild!)
    toNewest.addEventListener("click", () => this.showEnd())
  }

  /** Something new is at the end. */
  announce(isOwn: boolean): void {
    if (this.isAtEnd || isOwn) this.showEnd()
    else this.toNewest.hidden = false
  }

  /** Bring one entry into view and let it stand out for a moment. */
  point(node: HTMLElement): void {
    const { top, height } = node.getBoundingClientRect()
    const box = this.box.getBoundingClientRect()
    this.box.scrollTop += top - box.top - Math.max(16, (box.height - height) / 3)
    node.append(element("span", { class: "lc-pointer", "aria-hidden": "true" }))
    setTimeout(() => node.querySelector(".lc-pointer")?.remove(), 1_600)
  }

  showEnd(): void {
    this.box.scrollTop = this.box.scrollHeight
    this.isAtEnd = true
    this.toNewest.hidden = true
  }

  private look(): void {
    const { scrollHeight, scrollTop, clientHeight } = this.box
    this.isAtEnd = scrollHeight - scrollTop - clientHeight < NEAR_THE_END_PX
    if (this.isAtEnd) this.toNewest.hidden = true
  }
}
