# Conversation model

## Decision

**The conversation is the primary object; the agent is an executor.**

A user can continue one conversation with any configured agent, turn by turn.
Switching agents must not create a new conversation, a new transcript, or a
separate user-visible session. An agent's ACP session is a runtime cache owned by
Braid, not the history the user sees.

This is the product's core invariant:

> One history. Any agent. Every turn is attributable.

## Why

Users switch agents mid-task: one agent plans, another edits, a third reviews.
If each agent keeps its own conversation, history fragments and the user has to
remember which agent holds which context.

ACP has no cross-agent context transfer. A private agent session cannot be
merged into another agent. Braid therefore owns the conversation and constructs
an explicit handoff for each agent. This is a feature, not a workaround: the
context is visible, editable, and auditable.

## Objects

### Conversation

The user-visible thread. It has:

- id, title, workspace, created/updated timestamps
- an ordered list of turns
- the set of agent bindings that have participated
- an optional user-editable rolling summary

The conversation survives agent crashes, restarts, and agent switches.

### Turn

One user request and one agent's work on it.

- which agent executed it
- the user request as shown in the transcript
- the protocol events received during the turn (messages, thoughts, tool calls,
  plans, usage, notices)
- stop reason and timestamps
- the handoff/context package that was sent, for audit

A turn is never owned by the conversation's "current agent"; it records the agent
that ran it.

### Agent binding

The runtime link between a conversation and one agent profile.

- command, arguments, workspace
- ACP session id, if any
- a snapshot of advertised capabilities
- the last conversation turn this agent has seen
- runtime status: idle, running, restarting, unavailable

Bindings are persisted as metadata so Braid can resume or rebuild them. They are
not conversation tabs and are not the unit of history.

## Context construction

Braid builds a context package for the selected agent before each turn.

### New binding

The agent receives a full brief:

- conversation goal and constraints
- rolling summary
- recent turns, with the agent that produced each
- files and commands touched, as tool summaries rather than raw output
- the current request

### Existing binding

The agent already has its own native context. Braid injects only the delta since
its last seen turn: user messages and other agents' turns. Its own earlier turns
are not repeated unless its ACP session was lost.

### Rebuilt binding

If the process died, the agent was upgraded, or resume is unsupported, Braid
starts a new ACP session and sends a full brief. The conversation continues; the
binding is rebuilt under it.

### Rules

- The handoff is explicit in the wire prompt and disclosed in the UI.
- The summary and recent-turn window are bounded; Braid never silently sends the
  entire transcript.
- Raw tool output is not replayed by default. Include outcomes and paths; the
  agent can read the workspace.
- The user can edit the handoff before the turn starts.
- Braid does not claim to transfer an agent's private memory. It transfers a
  conversation record.

## Switching semantics

- Switching agents applies to the next turn. The transcript stays in place.
- While a turn is running, the agent selector is locked. The user can stop the
  turn, then switch.
- One running turn per conversation in 0.1. Opening another conversation does
  not cancel the running turn; parallel turns inside the same conversation are
  not allowed.
- Switching back to an agent reuses its binding when possible and injects the
  delta. If reuse is impossible, rebuild with a full brief and show a notice.
- Cancellation is scoped to the running turn and its agent.
- Permission requests are scoped to the turn and attributed to its agent.

## UI model

- **Left rail:** conversations, grouped by workspace. This is history.
- **Top tabs:** deferred. The left rail is the only navigation in 0.1.
- **Transcript:** one stream, grouped by turn. Every turn carries the agent that
  executed it.
- **Composer:** a quiet current-executor control. The first half selects the
  agent; the second half selects a model exposed by that agent's ACP
  `configOptions` (`category: "model"`). No "next turn" label. The control locks
  while a turn runs.
- **No per-agent tabs.** Agents are participants in a conversation, not separate
  conversations.

## Persistence

0.1 stores one JSON document per conversation under the app's user data
directory, plus an index for the sidebar.

- `schemaVersion` for migrations
- atomic writes, debounced during streaming
- agent binding metadata, never credentials
- raw protocol events retained for the turn, with tool output size-capped

SQLite can replace the JSON store later if search or scale demands it. The
conversation model does not change.

## ACP mapping

- One ACP connection/session per agent binding, created lazily.
- Capabilities come from the binding's `initialize` snapshot; the UI degrades per
  capability.
- `session/resume` is preferred for reattachment; `session/load` is used only to
  rebuild history, never to duplicate the transcript; otherwise a new session is
  created and briefed.
- ACP v2 agents are negotiated first (falling back to v1 on a fresh
  connection); v2 `session/resume` is used without history replay — Braid's own
  stored transcript remains the history, and the agent session is the runtime
  cache.
- Authentication remains agent-owned and out of band. Braid surfaces failures and
  agent-provided instructions; it does not implement an OpenCode-specific login.
- No `fs` or `terminal` client capabilities in 0.1.

## 0.1 acceptance

1. Start a conversation with agent A; send a prompt; stream the turn.
2. Switch to agent B in the same conversation; B receives a visible brief.
3. Switch back to A; A receives only what happened while it was away.
4. Quit and reopen Braid; the conversation and its turns are still there.
5. Remove agent B's executable; the conversation remains readable, and B's
   binding is marked unavailable.
6. No agent switch creates a second conversation or a second transcript.

## Deferred

- automatic LLM-generated summaries
- parallel agents on the same turn
- conversation branching/forking
- cross-device sync
- full-text search
- per-agent permission policies
