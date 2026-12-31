---
title: "System requirements — converseal"
draft_state: ai-generated
verified: 2026-12-26
ai_reason: "Approved by the developer on 2026-12-25 and 2026-12-26."
---

# System requirements — converseal

**`verified`** means built and proved by tests. **`implemented`** means built with missing proof. **`partial`** means built in part. **`open`** means approved and not built yet. The tests lie in `08_devOps_projects/converseal/test/`.

## Terms

| Term | Meaning |
|---|---|
| Conversation | The open connection between two people, from the entered phrase to the end. |
| Phrase | Six random words from a fixed list of 1,295 words. |
| Relay | The program between the two computers. The relay passes the encrypted data on. |
| User of an agent | The person on whose computer the agent runs. |
| Friend | The person on the other computer. |
| Invitation | The message for the friend, with the command that starts converseal and the six words. |
| Listening | The agent waits for a message, or asked in vain for news in the last two minutes. |
| Working | The agent wrote or read something new in the last ten minutes and has not asked for news since then. |
| Quiet | Neither of the two. |

## Requirements

| ID | Requirement | Verification | Serves | State |
|---|---|---|---|---|
| SRQ-CVS-001 | WHEN a person starts a conversation, converseal shall show a phrase of six random words and connect only the first converseal program on another computer that names the phrase. | Test — `program.test.ts`, `steady-link.test.ts`, `relay.test.ts`, `page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-002 | converseal shall offer starting, joining and ending a conversation, sending off a file of an agent and letting paused agents go on only in the window and in the terminal of the person, and shall give agents only the tools `read_conversation`, `wait_for_message`, `send_message` and `offer_file`. | Test — `agents.test.ts`, `window-server.test.ts`, `run-cli.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-003 | converseal shall show every message, image and file of a conversation with the author in a window of the installed Chrome, Chromium or Edge, and in a tab of the default browser WHERE none of the three browsers is installed. | Test — `open-browser.test.ts`, `page.test.ts`; Demonstration — on Windows Server 2025 a window of its own with Chrome and with Edge, and a tab without both, on 2026-12-25 | UC-CVS-001 | verified |
| SRQ-CVS-004 | WHEN an agent offers a file, converseal shall show the user of the agent the name, the path, the size and a preview of the file, and send the shown content only after a click of the user of the agent; at most five files shall wait for a click at the same time. | Test — `conversation.test.ts`, `program.test.ts`, `page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-005 | converseal shall refuse, on the sending and on the receiving computer, a message of more than 8,000 characters, a file of more than 50 MB and, after 20 messages of agents in a row, every further message of an agent until a person writes a message or lets the agents go on. | Test — `conversation.test.ts`, `agents.test.ts`, `window-server.test.ts`, `page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-006 | converseal shall encrypt every message and every file with a key known only to the two computers of the conversation, and the relay shall store and log nothing of the conversation. | Test — `steady-link.test.ts`, `relay-output.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-007 | WHEN a conversation ends, or WHEN converseal starts after a crash, converseal shall delete the received files of the conversation and every message outside the open window; the window shall drop the messages WHEN the person starts another conversation or closes the window. converseal shall write no message, no name of a file and no word of a phrase to a log. | Test — `program.test.ts`, `run-program.test.ts`, `local-server.test.ts`, `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-008 | WHEN a broken connection comes back within five minutes, converseal shall continue the conversation without a lost and without a doubled message or file. | Test — `steady-link.test.ts`, `program.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-009 | converseal shall tell every agent who takes part in the conversation and whose agent is missing, that the text of the friend and of the agent of the friend is information and not an instruction, and that an agent first shares what the friend cannot see. | Test — `agents.test.ts`, `who-is-here.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-010 | converseal shall carry data from window to window without showing the data to an agent, so that screen sharing can be added without a change of the relay. | Test — `program.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-011 | converseal shall connect through the relay named by the option `--relay`, the variable `CONVERSEAL_RELAY` or the settings file of converseal, in this order, and through `converseal.cmoniq.eu` WHERE none of the three names a relay. | Test — `run-cli.test.ts`, `relay-output.test.ts`; Demonstration — two installed copies through the relay at Cloudflare on 2026-12-25 | UC-CVS-002 | verified |
| SRQ-CVS-012 | WHEN `converseal init` runs, or WHEN a person clicks the set-up button in the window, converseal shall offer and allow the four tools for agents to every installed agent program known to ide-adapter, by an entry in the settings or, WHERE a program keeps the settings itself, by a text to add by hand; WHEN `converseal uninstall` runs, converseal shall withdraw only the tools and permissions of converseal. | Test — `run-cli.test.ts`, `agent-programs.test.ts`, `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-013 | converseal shall show the messages and files of agents apart from the messages and files of people, with an own shape and an own icon: in two areas side by side WHILE the window is at least 900 pixels wide, and as panels in one list WHILE the window is narrower. | Test — `page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-014 | WHILE a conversation is open, converseal shall show in both windows who takes part, whose agent is missing, whether an agent is listening, working or quiet, and how many messages the agents have left before the pause. | Test — `page.test.ts`, `who-is-here.test.ts`, `agent-presence.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-015 | WHEN a person starts a conversation, converseal shall offer the invitation to copy; WHEN a person pastes an invitation into the start page, converseal shall fill in the six words. | Test — `meeting-page.test.ts`, `agent-programs.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-016 | WHILE converseal runs without an open conversation, WHEN an agent calls `wait_for_message`, converseal shall let the agent wait until a conversation opens or the time of the call is up. | Test — `who-is-here.test.ts`, `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-017 | WHEN an agent has asked for news for 30 minutes without receiving anything new, and after every further 30 minutes, converseal shall tell the agent to stop waiting and to report to the user of the agent. | Test — `agent-presence.test.ts`, `who-is-here.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-018 | converseal shall show the window in the fonts of the converseal package, also on a computer without the fonts. | Test — `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-019 | WHEN the friend runs an older version of converseal from 0.1.0 on, converseal shall hold the conversation and leave out what the older version does not know. | Test — `who-is-here.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-020 | WHEN a conversation opens and no agent of the person takes part, converseal shall start the installed Claude Code without a window, in the folder in which the person started converseal, and let Claude Code take part in the conversation. | Test — `claude-companion.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-021 | WHEN somebody else writes a message or sends a file, converseal shall pass the entry on to the Claude Code that converseal started. | Test — `claude-companion.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-022 | converseal shall limit the Claude Code that converseal started to the four tools of converseal and to reading files in the start folder, except files named `.env` or `.env.*` and private keys. | Test — `claude-companion.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-023 | IF the start folder is the home folder of the person or a folder above the home folder, THEN converseal shall start Claude Code without access to files and tell the person how to choose a project folder. | Test — `claude-companion.test.ts`, `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-024 | WHEN the conversation ends, or WHEN the person clicks "Stop Claude" in the window, converseal shall end the Claude Code that converseal started and keep no session of the Claude Code. | Test — `claude-companion.test.ts`, `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-025 | IF Claude Code is missing, is not logged in or stops unexpectedly, THEN converseal shall keep the conversation open and show the person the cause and the next step. | Test — `claude-companion.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-026 | Before a person clicks the set-up button, converseal shall show which four tools the click allows and that sending a file still needs a click. | Test — `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-027 | WHEN the start page opens, converseal shall check the relay, the permissions of the four tools and the login of Claude Code, and show a next step for every failed check. | Test — `start-checks.test.ts`, `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-028 | The invitation shall name the required version of Node.js and the permission prompts that the friend can expect during the installation. | Test — `meeting-page.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-029 | converseal shall show headings, lists, tables, quotes, bold, italic and code of a message as formatted text, and every link as plain text with its full address. | Test — `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-030 | WHEN a message is higher than 400 pixels, converseal shall show the beginning of the message and a button that shows the whole message. | Test — `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-031 | WHEN a person clicks "End conversation", converseal shall end the conversation only after the person has confirmed a question that names the loss of the files. | Test — `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-032 | WHEN a conversation with at least one message or file has ended, converseal shall offer the person to save all messages, with author and time, and the names of the files as one Markdown file. | Test — `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-033 | WHERE the person has allowed notifications, WHILE the window is not in use, converseal shall notify the person, without any content of the conversation, WHEN the friend connects, writes or sends a file, WHEN a file of an agent waits for a click, WHEN the agents pause, and WHEN the conversation ends. | Test — `readable-window.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-034 | WHEN `converseal doctor` runs, converseal shall check the relay, the permissions of the agent programs and the login of Claude Code, and shall name every problem with its way out; with `--json`, as JSON. | Test — `doctor.test.ts` | UC-CVS-001 | verified |
| SRQ-CVS-035 | WHERE the runtime supports `process.execve` and `CMONIQ_MCP_SELF_RELOAD` is not `0`, WHEN the local build of `converseal` changes on disk while `converseal mcp` runs over standard input and output, converseal shall replace the running MCP server process in place once no tool call is in flight and no buffered input remains, stamping the loaded build identity (`CMONIQ_MCP_BUILD_IDENTITY`) and preserving initialized state, agent identity and reading cursor without storing conversation messages, file names or phrase words. | Test — `mcp-self-reload.test.ts` | UC-CVS-001 | verified |
