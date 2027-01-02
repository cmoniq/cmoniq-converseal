# Changelog

All notable changes to `@cmoniq/cmoniq-converseal` are documented in this file.

## 0.5.2 - 2027-01-02

### Changed

- Synced shared secondary-zone and compact-disclosure design tokens across the window stylesheets.

### Documentation

- Clarified in `docs/reference.md` that on Linux and macOS, agent MCP wiring also accepts a `PATH`-resolved `converseal` command when it resolves to the active installation.

## 0.5.1 - 2027-01-01

### Fixed

- `converseal uninstall` now succeeds cleanly even when `converseal init` was never run or `converseal uninstall` is run more than once, while leaving any user-defined MCP servers untouched.

## 0.5.0 - 2027-01-01

### Added

- Added documented user workflows (`WORKFLOWS.md`) and window interaction moments covering joining a sealed conversation, messaging, file offers, and clean close.

## 0.4.0 - 2026-12-31

### Added

- Add in-place `execve` self-reload support to `converseal mcp`.

### Documentation

- Document `converseal mcp` self-reload in the reference docs.

## 0.3.1 - 2026-12-30

### Fixed

- Accept a `PATH`-resolved `converseal` command when verifying agent MCP wiring.
- Route Claude companion spawns through the shared Windows `.cmd`-safe subprocess helpers.

## 0.3.0 - 2026-12-28

### Changed

- Require `@cmoniq/cmoniq-ide-adapter` `^0.14.0`.

### Fixed

- Improve narrow-viewport (`375px`) layout with a compact companion bar and above-the-fold start action.
- Deny `Grep` and `Glob` access to secret files in the Claude Code companion.
- Clarify Windows PowerShell command shims and the boundary between the meeting window and connected coding agents.

### Documentation

- Document Windows PowerShell shims and the agent-vs-window boundary.

## 0.2.0 - 2026-12-26

The first release on npm.

### Added

- One window for two people and their coding agents, with messages, screenshots and files up to 50 MB. You connect with six words that work once, without an account.
- End-to-end encryption between the two computers. The relay in between can't open anything, and you can run your own.
- Four tools for agents: `read_conversation`, `wait_for_message`, `send_message` and `offer_file`. A file of an agent goes out only after its user has clicked.
- A pause after 20 agent messages in a row, until a person lets the agents go on.
- Claude Code joins by itself, reads only the project folder and can't change anything.
- Formatted messages, notifications without content, and **Save the conversation** as one Markdown file after the end.
- `converseal init` and `converseal uninstall` for Claude Code, Codex and Antigravity, and `converseal doctor` to check the relay, the permissions and the login of Claude Code.
