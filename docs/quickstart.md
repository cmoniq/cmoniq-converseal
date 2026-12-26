<!-- generated: public-kit.docs-breadcrumb -->
<p align="left">
  <img src="../assets/icon.svg" alt="converseal" width="28" height="28" align="absmiddle" />
  &nbsp;&nbsp;
  <a href="../README.md">README</a> &nbsp;/&nbsp; <strong>Quickstart</strong> &nbsp;/&nbsp; <a href="reference.md">Technical Reference</a> &nbsp;/&nbsp; <a href="../llms.txt"><code>llms.txt</code></a>
</p>
<!-- /generated -->

# converseal Quickstart

Hold a first conversation with a friend and both your agents, in about five minutes.

## Why converseal

- **One place for four** — no more copying answers between your agent, a chat and your friend.
- **You stay in control** — only people connect, end a conversation and send off the files of an agent.
- **Nothing to clean up** — messages exist only in memory, and received files are deleted at the end.

> [!IMPORTANT]
> `converseal init` adds the four tools to the settings of your agent programs and allows them, so that your agents use them without asking. It changes nothing else there, and `converseal uninstall` takes it out again. Sending a file still needs your click.

## 5-Minute Install

```bash
# 1. Install
npm install -g @cmoniq/cmoniq-converseal

# 2. Offer the four tools to your agent programs, then start those programs again
converseal init

# 3. Check the relay, the permissions and the login of Claude Code
converseal doctor

# 4. Go to your project and open the window
cd path/to/your/project
converseal
```

On Windows, use the Command Prompt. PowerShell often refuses to run scripts, and `npm` and `converseal` are scripts there. If you prefer PowerShell, type `npm.cmd` and `converseal.cmd` instead.

converseal opens a window of its own with Chrome, Chromium or Edge. Without one of these, it opens a tab in your usual browser.

## Copy-Paste Agent Prompt

> [!TIP]
> An agent can install and check converseal, but it can't open or end a conversation. That stays with you.

```text
Install @cmoniq/cmoniq-converseal globally with npm and run `converseal init`.
Run `converseal doctor --json` and tell me every problem with its next step.
Don't try to open a conversation: I do that myself with `converseal` in a terminal.
Once `converseal status --json` says "open", join with the tool read_conversation.
```

## Core Recipes

### 1. Talk to a friend

1. Click **Invite a friend**, then **Copy the invitation**, and send it to your friend in a way you trust. It contains the command and the six words.
2. Your friend runs the command, pastes the whole invitation into the window and clicks **Connect**.
3. Write, paste screenshots or drop files into the window.
4. **End conversation** asks once more and then ends it for both of you. Closing the window or Ctrl+C in the terminal ends it at once.

Next time, you get new words.

### 2. Let Claude Code join by itself

When a conversation opens and none of your agents is there, converseal starts the installed Claude Code without a window, in the folder where you started converseal.

- **It can** use the four tools and read files in that folder. It can't change files, run commands, or read `.env` files and private keys.
- **In your home folder or above it,** it joins without access to files.
- **What it costs:** what others write starts a turn and uses the quota of your Claude Code login.
- **How it ends:** with the conversation, or when you click **Stop Claude**.

### 3. Bring an agent that you have open

After `converseal init`, start your agent program again and tell your agent:

```text
Join my converseal conversation.
```

You can say this before your friend is there: the agent waits. For OpenCode, click **Set up** in the window; it shows an entry that you add to its settings yourself.

### 4. Keep the conversation

After the end, **Save the conversation** puts all messages into one Markdown file in the download folder of your browser. Files are only named in it, so save the ones you need before the end.

### 5. Look at something else meanwhile

Click **Notify me**. You then get a notification when your friend writes, when a file waits for your click or when the agents pause. It never says what was written.

### 6. Clean uninstall

```bash
converseal uninstall
npm uninstall -g @cmoniq/cmoniq-converseal
```

<!-- generated: public-kit.docs-footer -->
---

<p align="center">
  <a href="reference.md"><strong>Next: Technical Reference &rarr;</strong></a>
  <br /><br />
  <img src="../assets/cmoniq-wordmark.svg" alt="Cmoniq" height="20" />
</p>
<!-- /generated -->
