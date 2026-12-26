import { byId } from "./element.js"

const STORED_THEME = "converseal:theme"

type Theme = "light" | "dark"

const systemPrefersLight = matchMedia("(prefers-color-scheme: light)")

function currentTheme(): Theme {
  const stored = localStorage.getItem(STORED_THEME)
  if (stored === "light" || stored === "dark") return stored
  return systemPrefersLight.matches ? "light" : "dark"
}

/** Follow the system until the person chooses a theme, and the person from then on. */
export function startTheme(): void {
  const toggle = byId("theme")
  const apply = (): void => {
    const theme = currentTheme()
    document.documentElement.dataset.theme = theme
    toggle.setAttribute("aria-checked", String(theme === "dark"))
  }
  toggle.addEventListener("click", () => {
    localStorage.setItem(STORED_THEME, currentTheme() === "dark" ? "light" : "dark")
    apply()
  })
  systemPrefersLight.addEventListener("change", apply)
  apply()
}
