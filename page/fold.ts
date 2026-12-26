import { element } from "./element.js"

/** A message higher than this shows only its beginning. The beginning is lower, so that a click always brings a good deal more. */
const FOLDS_ABOVE_PX = 400

/** Show the beginning of a long message, with a button for all of it. The width of the window decides how high a message is. */
export function foldWhenLong(content: HTMLElement): HTMLElement {
  const toggle = element("button", { type: "button", class: "lc-text-button" })
  const foldable = element("div", { class: "lc-foldable" }, element("div", { class: "lc-foldable-part" }, content), toggle)
  let isUnfolded = false
  const refresh = (): void => {
    const isLong = content.offsetHeight > FOLDS_ABOVE_PX
    toggle.hidden = !isLong
    toggle.textContent = isUnfolded ? "Show less" : "Show all"
    toggle.setAttribute("aria-expanded", String(isUnfolded))
    foldable.classList.toggle("is-folded", isLong && !isUnfolded)
  }
  toggle.addEventListener("click", () => {
    isUnfolded = !isUnfolded
    refresh()
    // The end of the message was in view. Without this, the person would stand somewhere further down.
    if (!isUnfolded) foldable.scrollIntoView({ block: "nearest" })
  })
  // The keyboard can reach code and tables in the hidden part.
  content.addEventListener("focusin", () => {
    if (isUnfolded || !foldable.classList.contains("is-folded")) return
    isUnfolded = true
    refresh()
  })
  refresh()
  new ResizeObserver(refresh).observe(content)
  return foldable
}
