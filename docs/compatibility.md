# Compatibility

Braid is an ACP **client**. For interoperability, **OpenCode's ACP
implementation is the behavioral baseline** we build and validate against. The
[ACP specification](https://agentclientprotocol.com) remains the semantic
reference; when the two differ, we prioritize the behavior that works with
OpenCode, record the difference, and do not force that quirk on other agents.

Other agents are asked to pass the same profile. Supersets are welcome; copying
OpenCode's gaps is not required.

## Behavioral baseline: OpenCode

OpenCode is the first user and the versioned acceptance target. Every Braid
release is tested against the pinned version before release; other agents are
then checked against the same profile.

Probe snapshot — **2026-12-09**, OpenCode **2.4.6**, ACP **v1**:

| Area | Result |
| --- | --- |
| `initialize`, `session/new`, `session/prompt`, `session/cancel` | yes |
| `session/update` (messages, thoughts, tools, plan, usage) | yes |
| `session/request_permission` | yes |
| `loadSession` | yes |
| `session/list`, `session/resume`, `session/close`, `session/delete` | yes |
| `session/fork` | advertised |
| MCP `http` / `sse` | yes / no |
| Prompt `image` / `embeddedContext` | yes / yes |
| Session config options (model) | yes |
| Agent auth via ACP `authenticate` | not implemented upstream; sign in with `opencode auth login` first |
| `/undo`, `/redo` over ACP | not available upstream |

Treat this table as a pinned snapshot, not a promise. Re-baseline deliberately
when OpenCode changes: update the profile, the probe output, and this table
together.

## Profile levels

An agent does not have to implement everything. It must be explicit about what
it supports.

| Level | Required | Scope |
| --- | --- | --- |
| **Core** | yes | stdio, `initialize`, `session/new`, `session/prompt`, `session/cancel`, `session/update`, `session/request_permission` |
| **Sessions** | recommended | `session/list`, `loadSession` / `session/resume`, `session/close` |
| **Rich** | optional | config options, images, embedded context, MCP HTTP, plans, usage, fork |

OpenCode 2.4.6 covers all three. A Core-only agent is a valid Braid agent; the UI
degrades per capability.

## First-class rules

1. **OpenCode behavior is the baseline.** Match its request/response and update
   sequences for the same scenario. OpenCode is the executable acceptance target,
   not a prose suggestion.
2. **Supersets are allowed; quirks are not required.** An agent may implement
   more than OpenCode. It is not required to reproduce OpenCode's known gaps.
   Document gaps instead of encoding them as requirements.
3. **Capabilities, not assumptions.** Omitted capability means unsupported. The
   UI degrades; the protocol layer does not guess.
4. **Baseline logic lives in the core; agent-specific logic does not.** A
   workaround stays behind a small, named profile with a comment and an upstream
   issue.
5. **Test one primary, one contrast, and fixtures.** OpenCode proves the happy
   path; a second real agent catches overfitting; mock agents cover edge cases
   such as permission denial, cancellation, and process exit.
6. **Use the ecosystem.** Prefer the ACP Registry for discovery and the ACP TCK
   for agent-side conformance over a private “works with Braid” claim.

## Probe an agent

The probe launches the agent over stdio, initializes it, creates a session, and
prints its capability matrix. Add `--prompt` to exercise one turn.

```bash
pnpm probe --cwd /path/to/project -- opencode acp
pnpm probe --cwd /path/to/project --prompt "Say hello" -- opencode acp
pnpm probe --json -- opencode acp
```

Options: `--cwd`, `--prompt`, `--json`, `--verbose`, `--timeout`.

The probe intentionally advertises no `fs` or `terminal` client capabilities and
answers permission requests with `cancelled`, so it inspects an agent without
granting it control of the machine.

For UI and conversation-flow work there is a tiny mock agent:

```bash
pnpm mock Alpha   # use "node scripts/mock-agent.mjs Alpha" in the app
```

It reports whether it received a plain prompt, a full brief, or a delta, can
request permission when the prompt contains "permission", and finishes a
"slow" prompt when cancelled. It is a test fixture, not a conformance target.

## Adding an agent

1. Run the probe without `--prompt`, then with a short prompt.
2. Open Braid, connect, send a prompt, cancel a turn, and answer a permission
   request when one appears.
3. Record the agent version, profile level (Core / Sessions / Rich), advertised
   capabilities, and known gaps in this file.
4. If it fails the Core profile, decide between an upstream fix and a scoped
   adapter; do not hide it in the session model.
5. File protocol deviations upstream with a minimal reproduction.

## Client status

Braid 0.5 supports:

- ACP v2 first, then ACP v1 on a fresh connection, over newline-delimited
  JSON-RPC on stdio (negotiated per agent at `initialize`; OpenCode currently
  selects v1, AI-Zen selects v2)
- text prompts and text/resource-link content
- `session/request_permission`
- `session/resume` / `session/load` when the agent supports them (v2 agents
  resume without history replay; Braid keeps its own transcript)
- session config options, including `category: "model"` selection
- no `fs` or `terminal` capabilities
- no auth flow; the agent must already be authenticated

Conversations, turns, and agent binding metadata are stored locally as JSON.
Not implemented yet: `session/list`, `session/close`, MCP server configuration,
image prompts, agent auth, elicitation, and v2 history replay.

## References

- [ACP v1 specification](https://agentclientprotocol.com/protocol/v1/overview)
- [ACP v2 (Preview) specification](https://agentclientprotocol.com/protocol/v2/overview)
- [ACP Test Compatibility Kit](https://github.com/agentclientprotocol/acp-tck)
- [ACP Registry](https://agentclientprotocol.com/get-started/registry)
