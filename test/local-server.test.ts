import assert from "node:assert/strict"
import { request } from "node:http"
import { test, type TestContext } from "node:test"
import { createKey, startLocalServer, type LocalServer } from "../src/local-server.js"
import { Refusal } from "../src/refusal.js"

const KEY = createKey()

async function start(t: TestContext): Promise<{ server: LocalServer; logged: string[]; call: (name: string, init?: RequestInit) => Promise<Response> }> {
  const logged: string[] = []
  const server = await startLocalServer({
    openRoutes: { "GET /hello": () => ({ hello: true }) },
    routes: {
      "POST /echo": ({ readJson }) => readJson(),
      "POST /refuse": () => {
        throw new Refusal({ verdict: "REFUSED: no.", cause: ["It is a test."], wayOut: "do nothing." })
      },
      "POST /break": async ({ readJson }) => {
        throw new Error(`broken by ${Object.keys(await readJson()).length} field`)
      },
      "GET /hang": ({ response }) => void response.writeHead(200).write("still here"),
    },
    key: KEY,
    log: { warn: (message: string, fields?: object) => void logged.push(`${message} ${JSON.stringify(fields)}`) },
  })
  t.after(() => server.close())
  const call = (name: string, init: RequestInit = {}): Promise<Response> => {
    const [method, path] = name.split(" ")
    return fetch(server.origin + path, { method, headers: { "X-Converseal-Key": KEY }, ...init })
  }
  return { server, logged, call }
}

test("only a caller with the key gets past the open routes", async (t) => {
  const { server, call } = await start(t)
  assert.deepEqual(await (await call("GET /hello", { headers: {} })).json(), { hello: true })
  assert.equal((await call("POST /echo", { headers: {}, body: "{}" })).status, 401)
  assert.equal((await call("POST /echo", { headers: { "X-Converseal-Key": createKey() }, body: "{}" })).status, 401)
  assert.deepEqual(await (await call("POST /echo", { body: '{"a":1}' })).json(), { a: 1 })
  assert.equal((await call("GET /echo")).status, 404)
})

test("a page of another site gets no answer, even when its name points to this computer", async (t) => {
  const { server } = await start(t)
  const status = await new Promise((resolve) => {
    const headers = { Host: `evil.example:${server.port}`, "X-Converseal-Key": KEY }
    request({ host: "127.0.0.1", port: server.port, path: "/hello", headers }, (response) => {
      response.resume()
      resolve(response.statusCode)
    }).end()
  })
  assert.equal(status, 421)
})

test("an address that makes no sense is answered, and the program goes on", async (t) => {
  const { server, call } = await start(t)
  const ask = (path: string): Promise<number | undefined> =>
    new Promise((resolve, reject) => {
      request({ host: "127.0.0.1", port: server.port, path }, (response) => resolve(response.resume().statusCode)).on("error", reject).end()
    })
  // `new URL` throws at each of these, and a page of any site could send them.
  for (const path of ["//[", "//a b", "http://["].map((path) => path.replace(" ", "%"))) assert.equal(await ask(path), 404, path)
  assert.equal((await call("GET /hello?now=%E0%A4%A")).status, 200, "a broken query harms nobody")
})

test("a refusal explains itself, and a failure is logged without what was sent", async (t) => {
  const { server, logged, call } = await start(t)
  const refused = await call("POST /refuse")
  assert.equal(refused.status, 422)
  assert.deepEqual(await refused.json(), { error: "REFUSED: no.\n  It is a test.\n  Way out: do nothing." })
  assert.equal(logged.length, 0, "a refusal is no failure")
  assert.equal((await call("POST /break", { body: '{"text":"my secret"}' })).status, 500)
  assert.equal((await call("POST /echo", { body: "[]" })).status, 500)
  assert.equal((await call("POST /echo", { body: JSON.stringify({ a: "x".repeat(600_000) }) })).status, 500, "a JSON body has a limit")
  assert.equal((await call("POST /echo", { body: "my secret" })).status, 500, "this is no JSON at all")
  assert.equal(logged.length, 4)
  assert.equal(logged.some((line) => line.includes("my secret")), false)
})

test("closing does not wait for a caller that never leaves", async (t) => {
  const { server, call } = await start(t)
  await call("GET /hang")
  const startedAt = Date.now()
  await server.close()
  assert.ok(Date.now() - startedAt < 2_000)
})

test("a server takes the port it prefers, and another one when that is taken", async (t) => {
  const { server } = await start(t)
  const startWith = (preferredPort: number): Promise<LocalServer> => startLocalServer({ openRoutes: {}, routes: {}, key: KEY, log: { warn: () => undefined }, preferredPort })
  const second = await startWith(server.port)
  const { port } = second
  await second.close()
  assert.notEqual(port, server.port)
  const third = await startWith(port)
  t.after(() => third.close())
  assert.equal(third.port, port)
})
