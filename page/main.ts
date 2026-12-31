import type { Item } from "../src/conversation/items.js"
import type { Phase } from "../src/program/phase.js"
import type { WindowEvent, WindowLimits, WindowOutcome, WindowState } from "../src/window/window-protocol.js"
import { showAgentsWelcome } from "./agents-welcome.js"
import { AskView } from "./ask-view.js"
import { CompanionView } from "./companion-view.js"
import { Composer } from "./composer.js"
import { byId } from "./element.js"
import { FileView } from "./file-view.js"
import { MeetingView } from "./meeting-view.js"
import { ProgramClient, type Silence } from "./program-client.js"
import { Notifier } from "./notifier.js"
import { RunMeter } from "./run-meter.js"
import { saveTalk } from "./save-talk.js"
import { Seal } from "./seal.js"
import { showTable } from "./table-view.js"
import { TalkView, type Layout } from "./talk-view.js"
import { startTheme } from "./theme.js"
import { describeDeletion, describeNumber, describeSize, describeWhyNot } from "./words.js"

const TOAST_MS = 5_000

/** From this width on, the agents get a room of their own next to the people. */
const TWO_ROOMS_FROM_PX = 900

type Screen = Phase["name"] | Silence

let toastTimer: number | undefined

/** Tell the person what just happened, without a click to close it. */
function showToast(text: string): void {
  const toast = byId("toast")
  toast.textContent = text
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.hidden = true), TOAST_MS)
}

/** Show one screen, and put the focus on its title so that a screen reader announces it. */
function showScreen(screen: Screen): void {
  if (document.body.dataset.screen === screen) return
  document.body.dataset.screen = screen
  for (const section of document.querySelectorAll<HTMLElement>("[data-for]")) section.hidden = !section.dataset.for!.split(" ").includes(screen)
  byId("end").hidden = screen !== "open"
  const start = screen === "open" ? byId("text") : [...document.querySelectorAll<HTMLElement>("[data-for] h2")].find((title) => title.checkVisibility())
  start?.focus({ preventScroll: true })
}

function fillLimits(limits: WindowLimits): void {
  const texts: Readonly<Record<string, string>> = {
    message: describeNumber(limits.messageCharacters),
    file: describeSize(limits.fileBytes),
    "agent-messages": describeNumber(limits.agentMessagesInARow),
  }
  for (const node of document.querySelectorAll<HTMLElement>("[data-limit]")) node.textContent = texts[node.dataset.limit!]!
}

/** The page of one window. It draws what the program tells it and decides nothing itself. */
class Page {
  private readonly files: FileView
  private readonly talk: TalkView
  private readonly asks: AskView
  private readonly meeting: MeetingView
  private readonly seal = new Seal()
  private readonly meter = new RunMeter()
  private readonly companion = new CompanionView()
  private composer?: Composer
  private limits!: WindowLimits
  private state?: WindowState
  private hasNews = false
  private readonly notifier = new Notifier(showToast)
  /** What was said stays in this window after the end, until the person goes on or closes it. */
  private said: readonly Item[] = []

  constructor(private readonly client: ProgramClient) {
    this.files = new FileView(client, showToast)
    this.meeting = new MeetingView(client, showToast)
    this.talk = new TalkView(this.files, () => this.showAgents())
    const reportOutcome = (outcome: WindowOutcome): void => {
      if (!outcome.added) showToast(describeWhyNot(outcome.why, this.limits))
    }
    this.asks = new AskView(byId("asks"), client, this.files, reportOutcome, showToast)
    this.connectControls()
    new ResizeObserver(([entry]) => this.arrange(entry!.contentRect.width)).observe(byId("stage"))
    this.arrange(byId("stage").clientWidth)
  }

  receive(event: WindowEvent): void {
    switch (event.type) {
      case "hello":
        this.limits = event.limits
        fillLimits(event.limits)
        this.meeting.setStartCommand(event.startCommand)
        this.composer ??= new Composer(this.client, event.limits, showToast)
        this.talk.clear()
        this.showState(event.state)
        for (const item of event.items) this.talk.put(item)
        break
      case "state":
        this.showState(event.state)
        break
      case "item":
        this.showItem(event.item)
        break
      case "window-message":
        // Nothing uses these yet. Screen sharing will set itself up with them.
        break
      case "stopped":
        // The end of listening shows it.
        break
    }
  }

  /** The conversation is over. Only what the person can still save stays, and it is not shown any more. */
  forget(): void {
    if (this.talk.said.length > 0) this.keepForSaving(this.talk.said)
    this.talk.clear()
    byId<HTMLDialogElement>("end-question").close()
    this.files.clear()
    this.composer?.clear()
    byId("table").hidden = true
  }

  private keepForSaving(said: readonly Item[]): void {
    this.said = said
    for (const offer of document.querySelectorAll<HTMLElement>("[data-save-offer]")) offer.hidden = said.length === 0
  }

  private showItem(item: Item): void {
    const isKnown = this.talk.has(item)
    this.talk.put(item, true)
    if (item.author.side === "friend" && document.hidden) this.hasNews = true
    // Agents write a lot among themselves, so only the friend is worth a notification.
    if (!isKnown && item.author.side === "friend" && item.author.agent === undefined && item.kind !== "go-on") this.notifier.tell(item.kind === "file" ? "Your friend sent a file" : "Your friend wrote")
    this.showTitle()
  }

  private showState(state: WindowState): void {
    const before = this.state
    this.state = state
    const { phase } = state
    if (before) this.tellAbout(before, state)
    this.notifier.showButton(phase.name === "waiting" || phase.name === "open")
    if (phase.name !== "open") this.forget()
    if (phase.name !== "ended") this.keepForSaving([])
    showScreen(phase.name)
    this.companion.show(state)
    this.asks.update(state, this.limits.agentMessagesInARow)
    this.composer?.setInterrupted(phase.name === "open" && phase.interrupted)
    byId("status").textContent = phase.name === "open" ? (phase.interrupted ? "Reconnecting" : "Connected") : ""
    this.meeting.show(state)
    this.seal.show(phase)
    showTable(state)
    this.showAgents()
    if (phase.name === "ended") {
      byId("ended-because").textContent = phase.because
      byId("ended-files").textContent = describeDeletion(phase.filesDeleted)
    }
    this.showTitle()
  }

  /** Notify about what needs the person, or what they were waiting for. */
  private tellAbout(before: WindowState, now: WindowState): void {
    if (before.phase.name !== "open" && now.phase.name === "open") this.notifier.tell("Your friend is here")
    if (before.phase.name === "open" && now.phase.name === "ended") this.notifier.tell("The conversation is over")
    if (now.waitingFiles.length > before.waitingFiles.length) this.notifier.tell("An agent wants to send a file")
    if (now.agentsPaused && !before.agentsPaused) this.notifier.tell("The agents are waiting for you")
  }

  /** Everything about the agents that changes with every message. */
  private showAgents(): void {
    if (!this.state || !this.limits) return
    showAgentsWelcome(this.state, this.talk.hasAgentItems, () => this.meeting.copySaying())
    const whereTheyWrite = document.body.dataset.layout === "one" ? this.talk.runningHead : document.querySelector("[data-of=agents] > .lc-room-head")
    this.meter.show(this.talk.hasAgentItems ? whereTheyWrite : undefined, this.state.agentMessagesLeft, this.limits.agentMessagesInARow, this.state.agentsPaused)
  }

  /** Two rooms next to each other, or everything in one: below a certain width there is only one. */
  private arrange(width: number): void {
    const layout: Layout = width >= TWO_ROOMS_FROM_PX ? "two" : "one"
    if (document.body.dataset.layout === layout) return
    document.body.dataset.layout = layout
    this.companion.setLayout(layout)
    // Both notices and blocking asks live in one bounded dock so the message stream keeps visible space.
    byId(layout === "two" ? "asks-room" : "asks-inline").append(byId("companion-note"), byId("asks"))
    byId(layout === "two" ? "agents-welcome-room" : "agents-welcome-inline").append(byId("agents-welcome"))
    this.talk.setLayout(layout)
    this.showAgents()
  }

  /** The title of the tab says when somebody waits for the person. */
  private showTitle(): void {
    const { count } = this.asks
    document.title = count > 0 ? `(${count}) Your click is needed` : this.hasNews ? "New message · converseal" : "converseal"
  }

  private connectControls(): void {
    const act = (path: `/api/${string}`, body?: object): void => {
      this.client.ask(path, body).catch((error: Error) => showToast(error.message))
    }
    for (const cancel of document.querySelectorAll("[data-cancel]")) cancel.addEventListener("click", () => act("/api/leave"))
    byId("stop-claude").addEventListener("click", () => act("/api/stop-claude"))
    byId("end").addEventListener("click", () => byId<HTMLDialogElement>("end-question").showModal())
    byId("end-now").addEventListener("click", () => {
      byId<HTMLDialogElement>("end-question").close()
      act("/api/leave")
    })
    for (const save of document.querySelectorAll("[data-save]")) save.addEventListener("click", () => showToast(`Saved as ${saveTalk(this.said)} in the download folder of your browser.`))
    byId("again").addEventListener("click", () => act("/api/reset"))
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return
      this.hasNews = false
      this.showTitle()
    })
    window.addEventListener("beforeunload", (event) => {
      if (["open", "waiting"].includes(document.body.dataset.screen!)) event.preventDefault()
    })
    window.addEventListener("pagehide", () => this.client.sayGoodbye())
    // The browser may bring a page back from its memory. Its connection is gone then.
    window.addEventListener("pageshow", ({ persisted }) => {
      // ajax-reload-allow: bfcache-restore — reconnects dropped SSE window after browser history restore
      if (persisted) location.reload()
    })
  }
}

startTheme()
byId("about-trigger").addEventListener("click", () => byId<HTMLDialogElement>("about").showModal())
const client = await ProgramClient.enter()
if (!client) {
  new Seal()
  showScreen("locked")
} else {
  const page = new Page(client)
  const silence = await client.listen((event) => page.receive(event))
  page.forget()
  showScreen(silence)
}
