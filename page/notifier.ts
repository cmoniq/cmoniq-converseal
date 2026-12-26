import { byId } from "./element.js"

/** Tells the person that something happened while they look at another window. It never says what was written. */
export class Notifier {
  private readonly ask = byId<HTMLButtonElement>("notify")

  constructor(onAnswer: (text: string) => void) {
    this.ask.addEventListener("click", async () => {
      const answer = await Notification.requestPermission()
      this.showButton(true)
      onAnswer(answer === "granted" ? "You get a notification when somebody needs you and this window is in the background." : "Your browser doesn't allow notifications for converseal. The title of the window still says when somebody needs you.")
    })
  }

  /** The question appears only as long as the browser has no answer. */
  showButton(isUseful: boolean): void {
    this.ask.hidden = !isUseful || !("Notification" in window) || Notification.permission !== "default"
  }

  tell(title: string): void {
    if (document.hasFocus() || !("Notification" in window) || Notification.permission !== "granted") return
    // The same tag replaces an older notification, so that they don't pile up, and "renotify" still announces the new one.
    const options = { tag: "converseal", renotify: true, icon: "icon.svg" }
    const note = new Notification(title, options)
    note.addEventListener("click", () => {
      window.focus()
      note.close()
    })
  }
}
