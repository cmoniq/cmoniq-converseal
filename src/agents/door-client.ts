import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { dirname } from "node:path"
import { KEY_HEADER } from "../local-server.js"

/** How the tools of an agent reach the running program. */
export interface Door {
  readonly pid: number
  readonly port: number
  readonly key: string
}

/** Tell the agents of this user where the program is. No other user can read it. */
export function writeDoorFile(path: string, door: Door): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  // An older file may be readable for others, and writing keeps the rights of a file.
  removeDoorFile(path)
  writeFileSync(path, JSON.stringify(door), { mode: 0o600, flag: "wx" })
}

export function removeDoorFile(path: string): void {
  rmSync(path, { force: true })
}

/** The entrance of the running program, or nothing when none is running. */
export function readDoorFile(path: string): Door | undefined {
  try {
    const { pid, port, key } = JSON.parse(readFileSync(path, "utf8")) as Partial<Door>
    return typeof pid === "number" && typeof port === "number" && typeof key === "string" ? { pid, port, key } : undefined
  } catch {
    return undefined
  }
}

/** The program understood the call and says no. The message tells the agent why. */
export class DoorRefusal extends Error {}

/** The program does not answer: it was stopped, or it crashed and left its file behind. */
export class DoorClosedError extends Error {}

/**
 * Ask the running program for something.
 *
 * NOTE: `fetch` gives up when an answer takes longer than five minutes, and an agent may wait
 * longer than that for a message.
 */
export function callDoor(door: Door, call: `${"GET" | "POST"} /${string}`, body: object = {}, signal?: AbortSignal): Promise<unknown> {
  const [method, path] = call.split(" ")
  return new Promise((resolve, reject) => {
    // connection: outside — the program of converseal itself
    const asked = request(
      { host: "127.0.0.1", port: door.port, method, path, signal, agent: false, headers: { [KEY_HEADER]: door.key } },
      (response) => {
        const pieces: Buffer[] = []
        response.on("data", (piece: Buffer) => pieces.push(piece))
        response.on("error", () => reject(new DoorClosedError("the answer broke off")))
        response.on("end", () => {
          const text = Buffer.concat(pieces).toString("utf8")
          try {
            const value = JSON.parse(text) as { error?: string }
            if (response.statusCode === 200) resolve(value)
            else if (response.statusCode === 422) reject(new DoorRefusal(value.error))
            else reject(new Error(`the running program answered with the status ${response.statusCode}: ${value.error}`))
          } catch {
            reject(new Error("another program answers in the place of converseal"))
          }
        })
      },
    )
    asked.on("error", (error) => reject(signal?.aborted ? error : new DoorClosedError(error.message)))
    asked.end(method === "POST" ? JSON.stringify(body) : undefined)
  })
}

/** Whether a program answers behind this entrance. */
export async function isDoorOpen(door: Door): Promise<boolean> {
  return callDoor(door, "GET /status").then(
    () => true,
    () => false,
  )
}
