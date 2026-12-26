import type { StartCheck } from "../src/window/window-protocol.js"
import { button, byId, element } from "./element.js"

/** What would fail in a conversation, each with the next step. */
export function showChecks(checks: readonly StartCheck[], onCheckAgain: () => void): void {
  const problems = checks.flatMap((check) => (check.state === "problem" ? [check] : []))
  const isChecking = checks.some(({ state }) => state === "checking")
  const nodes: Node[] = problems.flatMap(({ cause, nextStep }) => [element("p", {}, cause), element("p", { class: "lc-small-print" }, nextStep)])
  if (isChecking) nodes.push(element("p", { class: "lc-small-print" }, "Checking the relay and the login of Claude Code"))
  else if (problems.length > 0) nodes.push(button("Check again", onCheckAgain))
  else if (checks.length > 0) nodes.push(element("p", { class: "lc-small-print" }, "Checked: the relay answers, your agents may use the tools, and Claude Code is logged in."))
  byId("checks").replaceChildren(...nodes)
}
