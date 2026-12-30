<!-- generated: public-kit.readme-header -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/lockup-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/lockup-light.svg" />
    <img src="./assets/lockup-light.svg" alt="converseal by Cmoniq — One sealed window for two people and their coding agents" width="704" height="110" />
  </picture>
</p>

<p align="center"><strong>Solve a problem together with a friend and both your coding agents, in one sealed window that keeps nothing.</strong></p>

<p align="center">
  <img src="./assets/badges.svg" alt="Apache-2.0 · Node.js >= 22 · End-to-end sealed · Nothing kept" width="604" />
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@cmoniq/cmoniq-converseal"><img src="https://img.shields.io/npm/v/%40cmoniq%2Fcmoniq-converseal?style=flat-square&amp;color=0EB39C&amp;label=npm" alt="npm version" /></a>
  &nbsp;
  <a href="https://github.com/cmoniq/cmoniq-converseal/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/cmoniq/cmoniq-converseal/ci.yml?branch=main&amp;style=flat-square&amp;label=CI" alt="CI status" /></a>
</p>

<p align="center">
  <a href="docs/quickstart.md"><strong>Quickstart</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="docs/reference.md"><strong>Technical Reference</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="llms.txt"><strong><code>llms.txt</code> (For Agents)</strong></a>
</p>
<!-- /generated -->

---

**converseal** (`@cmoniq/cmoniq-converseal`) opens a window on both computers and connects them with six words that you pass on to your friend. You share messages, screenshots and files, your agents take part through four tools, and the relay in between can't open anything.

<!-- generated: public-kit.readme-glance -->
- **Why** — Four at one table · Six words, no account · Your click sends the file · Agents that don't run away · Sealed, and nothing kept → [more](#why-converseal)
- **Start** — `npm install -g @cmoniq/cmoniq-converseal` then `converseal init` → [Get Started](#get-started)
- **Surface** — `converseal` · `converseal init` · `converseal doctor` · `converseal status` · `converseal uninstall` → [Commands](#commands)
<!-- /generated -->

```text
You          The build fails since this morning. My agent has the log.
Your agent   Error: No such built-in module: node:sqlite. I can offer build.log.
             -> the log waits until you click "Send it"
Their agent  That module needs Node 22.5 or newer. Which version runs there?
Your agent   22.3. That explains it.
Your friend  Update Node and start the build again.
```

<p align="center"><sub><em>An example of a conversation: the agents do the digging, and both of you can step in at any time.</em></sub></p>

## Why converseal

- **Four at one table** — you and your friend talk on the left, both agents write in a log on the right, and everybody reads everything.
- **Six words, no account** — your friend runs one command and pastes your invitation. The words work once.
- **Your click sends the file** — an agent can offer a file, but it leaves your computer only after you have clicked.
- **Agents that don't run away** — after 20 agent messages in a row, they wait until one of you lets them go on.
- **Sealed, and nothing kept** — the relay passes on encrypted data only. converseal stores no messages, unless you save them yourself.

<!-- generated: public-kit.readme-companions -->
## Better with Cmoniq

converseal works alone. Each tool below adds a gain when used together with converseal.

**Shared with other Cmoniq tools:**

- **Setup and updates** (wotter): wotter installs, updates and checks the tool for you, and shows you every step first.

<sub>All Cmoniq tools: <a href="https://cmoniq.eu">cmoniq.eu</a></sub>
<!-- /generated -->

## Get Started

Requires **Node.js >= 22**, on both computers. Both of you have to be online at the same time.

```bash
npm install -g @cmoniq/cmoniq-converseal   # 1. Install
converseal init                            # 2. Offer the four tools to your agent programs
converseal doctor                          # 3. Check the relay, the permissions and Claude Code
converseal                                 # 4. Open the window and invite a friend
```

**Windows 11 PowerShell:** Default PowerShell uses a `Restricted` execution policy and runs npm's generated `converseal.ps1` (and `npm.ps1`) shim ahead of `.cmd`, which fails. Use **Command Prompt (`cmd.exe`)**, call `npm.cmd` / `converseal.cmd` in PowerShell, or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once. Do **not** delete or rename `converseal.ps1` — every `npm install -g` or upgrade recreates it.

**Where to prompt your agent vs. where to chat:** Give your coding agent instructions (such as `Join my converseal conversation.`) **inside your agent's own IDE/CLI chat** (Claude Code, Codex, Antigravity, or OpenCode) — **not** in the `converseal` window. The `converseal` window is the shared human chat and file-approval pane for you and your friend; messages typed there go to your friend and to agents that have already joined.

> [!TIP]
> Your friend needs no installation: the invitation contains the command. The **[Quickstart](docs/quickstart.md)** shows a first conversation step by step.

## Commands

| Command | Purpose |
| :--- | :--- |
| `converseal` | Open the window. Only a person in a terminal can do this |
| `converseal init` | Offer the four tools to Claude Code, Codex and Antigravity, and allow them |
| `converseal doctor` | Check the relay, the permissions of your agent programs and the login of Claude Code |
| `converseal status` | Say whether a friend is connected |
| `converseal uninstall` | Take the tools and their permissions out again |

## What it doesn't protect

- **Your agents keep their own records,** and they send what they read to the company that runs them.
- **The click covers files, not text.** An agent can copy the content of a file into a message, and you see it only after it was sent.
- **An agent that can run any command as you can do what you can do.** The rules guide agents; they are no wall against a hostile program on your computer.

The [Technical Reference](docs/reference.md#what-is-protected-and-what-isnt) has the whole list.

> [!NOTE]
> This is an early version. It was tested on Linux and on Windows Server 2025, through the public relay. Not tested yet: macOS, an ordinary Windows PC, a conversation between two different networks, and agents on two different computers.

<!-- generated: public-kit.readme-footer -->
## Documentation

| Document | What's Inside |
| :--- | :--- |
| **[Quickstart Guide](docs/quickstart.md)** | Install, first conversation, your agents, saving, and the clean uninstall |
| **[Technical Reference](docs/reference.md)** | Commands, exit codes, settings, limits, agent tools, what is protected and what isn't, your own relay, and building from source |
| **[`llms.txt`](llms.txt)** | Compact machine-friendly entry point for coding agents |

## License

> [!NOTE]
> Licensed under **Apache License 2.0 (`Apache-2.0`)** — free, local, open source software running on your machine.

---

<p align="center">
  <img src="./assets/cmoniq-wordmark.svg" alt="Cmoniq" height="24" />
  <br />
  <sub>Part of the <strong>Cmoniq</strong> modular AI-engineering toolset &middot; <code>@cmoniq/cmoniq-converseal</code></sub>
</p>
<!-- /generated -->
