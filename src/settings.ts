import { JsonConfigError, readJsonConfig } from "@cmoniq/cmoniq-config"
import { Refusal } from "./refusal.js"

/** The relay that is used when nothing else is said. */
export const DEFAULT_RELAY = "wss://converseal.cmoniq.eu"

/** The environment variable that names another relay. */
export const RELAY_VARIABLE = "CONVERSEAL_RELAY"

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

export interface SettingSources {
  /** From the command line. It wins over everything else. */
  readonly relayOption?: string
  readonly env: NodeJS.ProcessEnv
  readonly configFile: string
}

/** Read the address of a relay and refuse one that can't work. */
function readRelay(address: unknown, source: string): URL {
  const refuse = (cause: string): Refusal =>
    new Refusal({ verdict: `REFUSED: ${source} names no relay.`, cause: [cause], wayOut: `use an address such as ${DEFAULT_RELAY}.` })
  if (typeof address !== "string" || !URL.canParse(address)) throw refuse(`${JSON.stringify(address)} is not an address.`)
  const relay = new URL(address)
  if (relay.protocol !== "wss:" && relay.protocol !== "ws:") throw refuse(`${address} begins with "${relay.protocol}//" and not with "wss://".`)
  if (relay.protocol === "ws:" && !LOCAL_HOSTS.includes(relay.hostname)) {
    throw refuse(`${address} is not encrypted. "ws://" is only allowed for a relay on this computer.`)
  }
  if (relay.pathname !== "/" || relay.search !== "") throw refuse(`${address} has a path. The address of a relay ends after its name.`)
  return relay
}

function readConfigFile(path: string): Record<string, unknown> {
  try {
    return readJsonConfig(path)
  } catch (error) {
    if (error instanceof JsonConfigError && error.kind === "missing") return {}
    throw error
  }
}

/** The relay to use: from the command line, the environment, the settings file, or the default one. */
export function findRelay({ relayOption, env, configFile }: SettingSources): URL {
  if (relayOption !== undefined) return readRelay(relayOption, "--relay")
  const fromEnvironment = env[RELAY_VARIABLE]
  if (fromEnvironment !== undefined && fromEnvironment !== "") return readRelay(fromEnvironment, RELAY_VARIABLE)
  const { relay } = readConfigFile(configFile)
  return readRelay(relay ?? DEFAULT_RELAY, relay === undefined ? "the default" : `"relay" in ${configFile}`)
}
