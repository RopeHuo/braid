# Braid

**One surface for all your coding agents.**

Braid is an open-source desktop app for coding agents. It speaks the
[Agent Client Protocol](https://agentclientprotocol.com) (ACP), so any compatible
agent can run inside one native window: streaming text, tool calls, plans,
permission prompts, and session history.

> **Status: 0.0.1 — scaffolding.** The repository is being set up. Nothing runs yet.

## Why

Coding agents are powerful and awkward to live with. Today they arrive as a
terminal, a chat box, or a plugin inside someone else's editor. The agent is
fine; the surface is missing.

Braid is that surface. It does not try to be the agent, and it does not try to
be an IDE. It gives the agent a window, a transcript, and a human to ask.

## What it is

- **A GUI for coding agents.** Conversation, tool calls, plans, and permissions
  rendered as interface, not as text.
- **An ACP client.** Braid launches the agent, negotiates capabilities, sends
  prompts, consumes `session/update` events, and answers
  `session/request_permission`.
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

## Design

Two rules, borrowed from the RopeHuo / Strand design language:

- **Load first, glow later.** Structure before decoration.
- **One fire point per screen.** Exactly one thing should draw the eye.

## Stack

| Layer | Choice |
| --- | --- |
| Shell | Electron |
| Build | electron-vite |
| UI | React 19 + TypeScript |
| Styling | Tailwind CSS v4 |
| State | Zustand (event reducer) |
| Transport | ACP — JSON-RPC 2.0 over stdio |

Exact versions are pinned when the 0.0.1 shell lands.

## Roadmap

| Version | Scope |
| --- | --- |
| 0.0.1 | One window, one agent, one session. Send, stream, cancel. |
| 0.1 | Multiple sessions, history, workspace picker. |
| 0.2 | Permission prompts, tool call rendering, plans, usage. |
| v1 | Packaged builds, auto-update, multiple agents. |

## Development

Not runnable yet. When the 0.0.1 shell lands:

```bash
pnpm install
pnpm dev
```

Requirements: Node 22+, pnpm 9+.

## License

MIT © RopeHuo
