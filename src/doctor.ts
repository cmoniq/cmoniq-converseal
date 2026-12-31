import { readConnectionData, readMapExtension } from "@cmoniq/cmoniq-config"
import { formatDoctorConnectionLines, inspectDoctorConnections } from "@cmoniq/cmoniq-map"
import type { StartChecks } from "./start-checks.js"
import type { StartCheck } from "./window/window-protocol.js"

/** What a check is called in the terminal. */
const TITLES: Readonly<Record<StartCheck["name"], string>> = {
  relay: "Relay",
  permissions: "Permissions of your agent programs",
  claude: "Claude Code",
}

export interface DoctorOptions {
  readonly checks: Pick<StartChecks, "list" | "run">
  readonly version: string
  readonly relay: URL
  readonly asJson: boolean
  readonly print: (text: string) => void
  readonly env?: NodeJS.ProcessEnv
}

/** The window has a button for the set-up, the terminal has a command. */
function forTerminal(check: StartCheck): StartCheck {
  if (check.name !== "permissions" || check.state !== "problem") return check
  return { ...check, nextStep: 'Run "converseal init", then start your agent program again.' }
}

/** Run the checks of the window without the window. The exit code is 1 when something is missing. */
export async function runDoctor({ checks, version, relay, asJson, print, env = process.env }: DoctorOptions): Promise<number> {
  await checks.run()
  const results = checks.list().map(forTerminal)
  const isReady = results.every(({ state }) => state === "ok")
  const connections = inspectDoctorConnections(
    "converseal",
    () => readConnectionData(env),
    () => readMapExtension(env),
  )
  if (asJson) {
    print(JSON.stringify({ ok: isReady, version, relay: relay.href, checks: results, connections }))
    return isReady ? 0 : 1
  }
  print(`converseal ${version}`)
  for (const check of results) {
    if (check.state === "problem") print(`PROBLEM  ${TITLES[check.name]}: ${check.cause}\n         Way out: ${check.nextStep}`)
    else print(`OK       ${TITLES[check.name]}`)
  }
  for (const line of formatDoctorConnectionLines(connections)) {
    print(`MAP      ${line}`)
  }
  return isReady ? 0 : 1
}
