import { byId, element } from "./element.js"

/** With this share of the messages left, the break is close. */
const IS_CLOSE_FROM = 0.25

/** Shows how many messages the agents may still write before a person has to agree. It runs empty like a tank. */
export class RunMeter {
  /** Kept here, because the panel in which it stands goes away together with the conversation. */
  private readonly node = byId("run-meter")

  /** It stands where the agents write at the moment, and nowhere while they don't. */
  show(place: Element | null | undefined, left: number, limit: number, isPaused: boolean): void {
    if (!place) return this.node.remove()
    if (this.node.parentElement !== place) place.append(this.node)
    this.node.dataset.state = isPaused ? "paused" : left <= limit * IS_CLOSE_FROM ? "close" : "running"
    this.node.title = `After ${limit} messages in a row, the agents wait until one of you writes something or lets them go on.`
    const ticks = element("span", { class: "lc-run-ticks", "aria-hidden": "true" }, ...Array.from({ length: limit }, (_, at) => element("i", at < left ? { class: "is-left" } : {})))
    this.node.replaceChildren(ticks, element("span", {}, isPaused ? "Waiting for one of you" : `${left} more until a break`))
  }
}
