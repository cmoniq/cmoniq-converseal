import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { findClaude } from "../src/companion/claude-program.js"

test("findClaude on win32 prefers native claude.exe and falls back to npm claude.cmd shim", (t) => {
  const root = mkdtempSync(join(tmpdir(), "converseal-claude-prog-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const home = join(root, "home")
  const npmBin = join(root, "npm-bin")
  const nativeBin = join(root, "native-bin")
  mkdirSync(home, { recursive: true })
  mkdirSync(npmBin, { recursive: true })
  mkdirSync(nativeBin, { recursive: true })

  // 1. Only npm claude.cmd exists on PATH -> discovered via resolveWindowsExecutable fallback
  const cmdShim = join(npmBin, "claude.cmd")
  writeFileSync(cmdShim, "@echo off\r\n", "utf8")
  const envShimOnly: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    PATH: npmBin,
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
  }
  assert.deepEqual(findClaude(envShimOnly, "win32"), [cmdShim])

  // 2. When native claude.exe also exists, prefer native claude.exe directly over .cmd shim
  const nativeExe = join(nativeBin, "claude.exe")
  writeFileSync(nativeExe, "MZ", "utf8")
  const envWithNative: NodeJS.ProcessEnv = {
    HOME: home,
    USERPROFILE: home,
    PATH: `${npmBin};${nativeBin}`,
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
  }
  assert.deepEqual(findClaude(envWithNative, "win32"), [nativeExe])
})
