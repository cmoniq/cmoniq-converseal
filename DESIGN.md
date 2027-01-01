# Converseal UI — Structural Design

## 1. Primary user jobs
- **Job 1 (primary):** Connect two people and both of their coding agents via a one-time six-word invitation in under 30 seconds, then collaborate in one encrypted conversation without repeating context.
- **Job 2 (secondary):** Gate agent file transfers (`Send it` / `Don't send` / `Open`) and 20-message agent pauses (`Go on`) without leaving the live conversation, and optionally export a Markdown transcript once the session ends.

## 2. Screen archetype
- **Archetype:** `A5 — Focused Conversation / Gate` (`05_documentation/06_design/screen-archetypes.md`), `Operate` mode — with a documented responsive two-room extension at `>= 900px` (`SRQ-CVS-013`).
- **Why:** Keeps human dialogue calm and focused while giving autonomous agent chatter and explicit human approval gates a dedicated secondary room on wide screens, collapsing cleanly into one stream below `900px`.

## 3. Screen anatomy & primary flow
- **Top bar:** Left = `Converseal` SVG wordmark (`lc-wordmark`). Center (open conversation only) = 4-seat presence and encrypted-seal strip (`lc-seating`: `You`, local agent, seal, `Your friend`, remote agent; wraps to its own centered row below `1020px`). Right (max 3–4 controls; avoid forcing a 2-row bar on narrow screens when only 2 controls are visible) = contextual `End conversation` danger button (open only), conditional `Notify me` / `Stop Claude`, canonical `.lc-theme-toggle`, and working `i` guide (`#about`).
- **Primary canvas (phase-driven stage):**
  - `start` / `connecting` / `waiting`: Two-sided meeting view (`Your side` local agent readiness/setup + seal bridge + `Your friend's side` `Invite a friend` CTA or 6-word `Connect` form). On narrow screens (`< 760px`), order `Your friend's side` (`Invite` / `Connect`) above `Your side` so the primary action sits above the fold.
  - `open`: At `>= 900px` (`data-layout="two"`), left `You and your friend` balloon stream + bottom composer (`lc-writer`), right dark-themed `The agents` log with turn meter (`lc-run-meter`) and anchored approval gates (`#asks`). Below `900px` (`data-layout="one"`), single centered stream with inline folded agent panels (`RunPanel`) and `#asks-inline` height-capped (compacting secondary notices like `#companion-note`) so `#people-scroll` always keeps visible message space.
  - `ended` / `locked` / `stopped`: Centered status card with sleeping seal, file-deletion notice, optional `Save the conversation` Markdown export, and `Start another conversation`.
- **Detail / action surface:** Anchored approval cards (`Send it` / `Don't send` / `Open`, `Go on`), attachment viewer modal (`#viewer`), end confirmation modal (`#end-question`), and in-place `i` guide (`#about`).
- **Primary flow (`<= 2` interactions):**
  - *Connect:* Click `Invite a friend` → `Copy the invitation` (or paste 6 words → `Connect`).
  - *Talk or approve:* Write in `#text` + `Send`, or click `Send it` / `Don't send` on a pending agent file offer (1 click).

### Moments

The steps and the recovery of each job are in [WORKFLOWS.md](./WORKFLOWS.md).

| Moment | First look | Linked target | Quiet | Held back |
|---|---|---|---|---|
| **1. Meet (`start` / `waiting`)** | `Invite a friend`, or `Copy the invitation` | Readiness of the own agents | `Copy only the words`, `Cancel` | What the invitation says |
| **2. Talk and decide (`open`)** | Newest messages of the people | A waiting file or a pause | `Stop Claude`, `Notify me` | Long messages, folded |
| **3. After the end (`ended`)** | The conversation is over | `Save the conversation` | `Start another conversation` | The messages |

## 4. Disclosure budget
- **Always visible (Tier 1):** Active phase card; during `open`, human message stream, reply composer, seat presence strip, agent turn meter, and pending file-offer / pause gates.
- **On-demand pane / drawer (Tier 2):** Side-by-side `The agents` room (`>= 900px`), cross-room jump pills (`N messages from the agents` / `You wrote`), and `New messages below` scroll catch-up buttons.
- **Folded in place (Tier 3):** `What the invitation says` raw invite preview (`lc-fold`), agent runs in single-column mode (`RunPanel`), messages taller than `400px` with an expand button (`SRQ-CVS-030`), and local agent setup diagnostics (`#by-hand`, `#checks`, compact dismissible `#companion-note`).
- **Modal only (Tier 4):** `End the conversation?` destructive confirmation (`#end-question`, `SRQ-CVS-031`), attachment viewer (`#viewer`), and `How converseal works` `i` dialog (`#about`, already wired). Never stack modals.

## 5. Cardinality & edge states
- **Empty (`0` messages):** Calm `You are connected` welcome state with happy seal and agent-joining instructions.
- **Typical load:** 2 people + 1–2 agents, 5–40 messages, 0–3 file offers per conversation.
- **Dense (`200+` messages / bursts / long URLs):** Messages over `400px` fold with an expand toggle (`SRQ-CVS-030`); agent bursts auto-pause after `20` consecutive agent messages (`SRQ-CVS-005`) until a human writes or clicks `Go on`; long paths and URLs wrap cleanly (`overflow-wrap: anywhere`) as plain text (`SRQ-CVS-029`). On `375px`, `#asks-inline` stays height-capped so messages remain visible above the composer, and all touch controls meet `>= 44×44px`.
- **Offline / error / read-only:** Network drops show explicit `Reconnecting` status; reused window URLs render `locked`; backend exit renders `stopped` while retaining the in-window Markdown save offer (`SRQ-CVS-032`).

## 6. Anti-goals & flavor overrides
- **Explicit anti-goals:**
  - Never expose autonomous `Send file`, `End conversation`, or `Go on` actions to agents — those gates stay human-only (`SRQ-CVS-002`).
  - No multi-room sidebar, channel switcher, search bar, or persistent server-side chat history (ephemeral conversation; received files delete on end per `SRQ-CVS-007`).
  - Never render clickable auto-linked external URLs in messages (all links stay plain text with full address per `SRQ-CVS-029`).
  - Keep `page.css` strictly layout-only; never duplicate `lc-*` visual styles locally.
- **Flavor / visual overrides:** General Ligne Claire UI (`tokens.css`, `core.css`, `components.css`) + Project-specific UI (`projects/converseal.css` for the two-room conversation, meeting stage, seal mascot, wordmark, and 6-word ticket, derived from General UI primitives) + self-hosted `woff2` fonts (`SRQ-CVS-018`) and intentional `data-theme="dark"` on the agent room (`[data-of="agents"]`) to visually separate agent telemetry from human balloons.
