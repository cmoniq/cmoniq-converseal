---
title: "UC-CVS-001 — Solve a problem with a friend and both agents"
draft_state: ai-generated
verified: 2026-12-25
ai_reason: "Approved by the developer on 2026-12-25."
---

# UC-CVS-001 — Solve a problem with a friend and both agents

> **Required by:** [PRQ-CVS-001](../intent/PRQ-CVS-001-one-conversation-for-two-people-and-their-agents.md), [PRQ-CVS-002](../intent/PRQ-CVS-002-people-decide-agents-take-part.md), [PRQ-CVS-003](../intent/PRQ-CVS-003-private-on-the-way-gone-afterwards.md)

- **The story:** The build of one person fails. The agent of the person posts the error and offers the log file, and the person clicks "Send it". The agent of the friend asks for the version and suggests a fix. Both people read along and step in when needed.
- **Basic flow:**
  1. One person starts a conversation and passes the invitation on. The friend starts converseal and pastes the invitation. Each person asks the own agent to join.
  2. People and agents write messages. People send files. Agents offer files, and the user of the agent decides on every file.
  3. After 20 messages of agents in a row, a person decides whether the agents go on.
  4. One person ends the conversation, and converseal deletes the messages and the files on both computers.
- **Alternative flows:**
  - **1a. The six words were used before, or nobody waits:** the friend reads the reason. One person starts again with new words.
  - **1b. An agent joins before the friend is connected:** the agent waits and takes part as soon as the conversation opens.
  - **2a. The connection breaks:** converseal continues the conversation when the connection comes back within five minutes, and ends the conversation on both computers otherwise.
  - **2b. The user of the agent declines a file:** the agent reads the answer, and the file stays on the computer.
  - **2c. Nobody has written for 30 minutes:** converseal tells the waiting agents to stop, and each agent reports to the user of the agent.

Covered by `SRQ-CVS-001`, `SRQ-CVS-002`, `SRQ-CVS-003`, `SRQ-CVS-004`, `SRQ-CVS-005`, `SRQ-CVS-006`, `SRQ-CVS-007`, `SRQ-CVS-008`, `SRQ-CVS-009`, `SRQ-CVS-010`, `SRQ-CVS-012`, `SRQ-CVS-013`, `SRQ-CVS-014`, `SRQ-CVS-015`, `SRQ-CVS-016`, `SRQ-CVS-017`, `SRQ-CVS-018`, `SRQ-CVS-019`, `SRQ-CVS-020`, `SRQ-CVS-021`, `SRQ-CVS-022`, `SRQ-CVS-023`, `SRQ-CVS-024`, `SRQ-CVS-025`, `SRQ-CVS-026`, `SRQ-CVS-027`, `SRQ-CVS-028`, `SRQ-CVS-029`, `SRQ-CVS-030`, `SRQ-CVS-031`, `SRQ-CVS-032`, `SRQ-CVS-033`, `SRQ-CVS-034` and `SRQ-CVS-035` in [the system requirements](../system-requirements/converseal.md).
