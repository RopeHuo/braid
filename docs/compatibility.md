# Compatibility

Braid is an ACP **client**. The contract is the
[Agent Client Protocol](https://agentclientprotocol.com), not any single agent.

We develop against one reference agent so the first-run path is proven, but the
core stays capability-based. Agent-specific behavior belongs in an agent profile
or a documented compatibility note, never in the session model.

## Reference profile: OpenCode

OpenCode is the first user and the first acceptance baseline. Every Braid release
is tested against it before release; other agents are then checked against the
same contract.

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

Treat this table as a snapshot, not a promise. Re-run the probe after upgrading
an agent.

## First-class rules

1. **ACP is the source of truth.** If OpenCode and the spec disagree, follow the
   spec and report the deviation upstream.
2. **Capabilities, not assumptions.** Omitted capability means unsupported. The
   UI degrades; the protocol layer does not guess.
3. **No agent-specific code in the core.** Workarounds stay behind a small,
   named profile with a comment and an upstream issue.
4. **Test one primary, one contrast, and fixtures.** OpenCode proves the happy
   path; a second real agent catches overfitting; mock agents cover edge cases
   such as permission denial, cancellation, and process exit.
5. **Use the ecosystem.** Prefer the ACP Registry for discovery and the ACP TCK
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

## Adding an agent

1. Run the probe without `--prompt`, then with a short prompt.
2. Open Braid, connect, send a prompt, cancel a turn, and answer a permission
   request when one appears.
3. Record the agent version, advertised capabilities, and known gaps in this
   file.
4. File protocol deviations upstream with a minimal reproduction.
5. Keep any workaround scoped to the agent profile.

## Client status

Braid 0.0.1 advertises:

- ACP v1 over newline-delimited JSON-RPC on stdio
- text prompts and text/resource-link content
- `session/request_permission`
- no `fs` or `terminal` capabilities
- no auth flow yet; the agent must already be authenticated

Not implemented yet: `session/list`, `session/load`, `session/resume`,
`session/close`, MCP server configuration, image prompts, agent auth, and
session persistence.

## References

- [ACP v1 specification](https://agentclientprotocol.com/protocol/v1/overview)
- [ACP Test Compatibility Kit](https://github.com/agentclientprotocol/acp-tck)
- [ACP Registry](https://agentclientprotocol.com/get-started/registry)
