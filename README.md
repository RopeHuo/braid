# Braid

**One history. Any agent.**

Braid is an open-source desktop app for coding agents. It speaks the
[Agent Client Protocol](https://agentclientprotocol.com) (ACP), so any compatible
agent can run inside one native window: streaming text, tool calls, plans,
permission prompts, and session history.

> **Status: 0.5.3 — conversations, ACP v1 and v2 agents, model and thinking controls, automatic updates.** One window, one local
> history, any agent. Start with one ACP agent, then switch executors between
> turns. Braid keeps the transcript, briefs a new agent, and gives a returning
> agent only what it missed.

## Download

Builds are attached to the
[latest release](https://github.com/RopeHuo/braid/releases/latest):

- **macOS Apple Silicon:** `Braid-<version>-arm64.dmg` (recommended) or `.zip`.
- **Windows x64:** `Braid-<version>-x64.exe` (installer) or `.zip` (portable).

None of the builds are code-signed yet. On macOS, right-click `Braid.app` →
**Open** and confirm. If macOS still blocks it after copying to `/Applications`:

```bash
xattr -dr com.apple.quarantine /Applications/Braid.app
```

On Windows, SmartScreen may warn on first launch: choose **More info** →
**Run anyway**.

**Updates:** starting with 0.3.0 on macOS and 0.4.0 on Windows, the installed
app checks GitHub Releases and installs updates in place. If you are on macOS
0.2.0 or Windows 0.3.0, install this release manually once; after that, updates
arrive in the app. The portable Windows zip does not update in place; use the
installer.

Braid does not ship an agent. Install and authenticate one first (for example
OpenCode), then type its ACP command on the start screen.

## Why

Coding agents are powerful and awkward to live with. Today they arrive as a
terminal, a chat box, or a plugin inside someone else's editor. The agent is
fine; the surface is missing.

Braid is that surface. It does not try to be the agent, and it does not try to
be an IDE. It gives the agent a window, a transcript, and a human to ask.

## What it is

- **A GUI for coding agents.** Conversation, tool calls, plans, and permissions
  rendered as interface, not as text.
- **One conversation, any agent.** Switch executors between turns; the transcript
  and task context stay in one place.
- **An ACP client.** Braid launches the agent, negotiates ACP v2 first and
  falls back to v1 on a fresh connection, sends prompts, consumes
  `session/update` events, and answers `session/request_permission`.
- **Mac-native where it matters.** System appearance, native menus, context
  menus, and confirmation sheets, while the Strand surface stays Braid's own.
- **Updates itself.** Sparkle on macOS, `electron-updater` on Windows; both
  download in the background and verify the package before installing.
- **Local by default.** The agent runs on your machine. Nothing is proxied
  through a server.

## What it isn't

- **Not an agent.** Braid does not call models, write code, or run tools on its
  own.
- **Not an editor.** No file tree, no diff editor, no language server — at least
  not in v1.
- **Not a terminal.** Some agents only speak TUI. Braid can host one as a
  compatibility layer, but that is a fallback, not the product.
- **Not a hosted service.** No account, no sync, no cloud.

## How it works

Braid is the **Client** half of ACP. The agent owns the loop; Braid owns the
window, the workspace, and the permissions.

```text
Braid (Electron)                          Agent
  │  initialize ─────────────────────────►│  version + capabilities
  │  session/new ────────────────────────►│  sessionId
  │  session/prompt ─────────────────────►│
  │◄────── session/update ────────────────│  messages, thoughts, tool calls, plans
  │◄── session/request_permission ────────│  human in the loop
  │─────── result ───────────────────────►│
  │◄──────────────────── result ──────────│  stopReason
```

`session/prompt` stays open for the whole turn, so the client treats it as a
long-lived request rather than a call with a timeout. That shape is what the
event-driven store is built around.

Braid advertises no `fs` or `terminal` client capabilities in 0.1. The agent
uses its own local tools; the wire carries the turn, not the machine.

A **conversation** is the unit of history, not an agent session. Each agent
binding owns an ACP session, resumes it when the agent supports that, and is
otherwise rebuilt with a visible brief. The transcript lives in one local JSON
document per conversation, so switching agents never splits the task history.

## Design

Two rules, borrowed from the RopeHuo / Strand design language:

- **Load first, glow later.** Structure before decoration.
- **One fire point per screen.** Exactly one thing should draw the eye.

Light and dark are both first-class. Braid follows the system appearance and
switches live when the OS theme changes.

## Stack

| Layer | Choice |
| --- | --- |
| Shell | Electron 45 |
| Build | electron-vite 6 + Vite 8 |
| UI | React 19 + TypeScript 7 |
| Styling | Tailwind CSS v4 |
| State | `useReducer` over the ACP event stream |
| Transport | ACP v1/v2 — JSON-RPC 2.0 over stdio, negotiated per agent |
| Protocol | `@agentclientprotocol/sdk` |
| Markdown | react-markdown + GFM |

## Roadmap

| Version | Scope |
| --- | --- |
| 0.0.1 | One window, one agent, one session. Send, stream, cancel, permission prompts. |
| 0.1 | Conversations, multiple agents per conversation, local history, handoff, model selection. |
| 0.2 | Windows x64 support. |
| 0.3 | Rich tool rendering, plans, usage, auth flows, code highlighting, macOS auto-update. |
| 0.4 | Windows auto-update. |
| 0.5 | ACP v2 support alongside v1, negotiated per agent. |
| v1 | Agent discovery, broader platforms. |

## Development

Requirements: Node 22+, pnpm 9+, and an ACP-compatible agent installed on the
machine. Braid launches the command you type on the start screen; this build
was tested with OpenCode:

```bash
opencode acp
```

The agent must already be authenticated. Braid does not run its own auth flow
yet, and it does not proxy model traffic.

```bash
pnpm install
pnpm dev          # dev server + Electron
pnpm test         # store, handoff, and conversation-flow tests
pnpm typecheck    # main, preload, renderer
pnpm build        # typecheck + production bundles in out/
pnpm start        # preview the production build
pnpm dist:mac     # macOS arm64 DMG + zip in dist/
pnpm dist:win     # Windows x64 installer + zip in dist/
pnpm probe --cwd . -- opencode acp   # inspect any ACP v1 or v2 agent
pnpm mock Alpha   # tiny ACP v1 agent for switching/handoff checks
pnpm mock:v2 Alpha   # the same mock speaking ACP v2
```

Packaging is described in [docs/release.md](docs/release.md), including macOS
Developer ID signing, notarization, Windows x64 installers, and the unsigned
fallback for local test builds.

The start screen remembers the last workspace and agent command locally.
Conversations, turns, and agent bindings are stored under Electron's `userData`
directory. The transcript survives restarts, agent crashes, and agent switches;
an unfinished turn is marked interrupted on the next open.

## Compatibility

**OpenCode is the first user and the behavioral baseline.** Other agents target
the same versioned ACP profile; supersets are welcome, and OpenCode's known gaps
are not requirements.

See [docs/compatibility.md](docs/compatibility.md) for the current matrix,
profile levels, the probe workflow, and the agent onboarding checklist.
See [docs/conversation-model.md](docs/conversation-model.md) for the
conversation/agent runtime model.

## License

MIT © RopeHuo
