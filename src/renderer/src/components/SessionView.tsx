import { useLayoutEffect, useRef, type JSX } from 'react'
import type {
  AgentProfile,
  AgentRuntime,
  ConversationRecord,
} from '../../../shared/types'
import { agentLabel } from '../lib/agents'
import type { ConversationState } from '../state/conversation'
import { AgentModelControl } from './AgentModelControl'
import { Composer } from './Composer'
import { HandoffBar } from './HandoffBar'
import { PermissionBar } from './PermissionBar'
import { Transcript } from './Transcript'

export type HandoffState = {
  text: string
  edited: boolean
  loading: boolean
}

type SessionViewProps = {
  conversation: ConversationRecord
  state: ConversationState
  agents: AgentProfile[]
  runtimes: AgentRuntime[]
  selectedAgentId: string | null
  selectedAgent: AgentProfile | null
  selectedRuntime: AgentRuntime | null
  draft: string
  sending: boolean
  handoff: HandoffState | null
  composerError: string | null
  onDraftChange: (value: string) => void
  onSend: () => void
  onCancel: () => void
  onDecide: (requestId: string, optionId: string | null) => void
  onReconnect: () => void
  onSuggest: (text: string) => void
  onSelectAgent: (agentId: string) => void
  onSelectModel: (modelId: string) => void
  onAddAgent: (command: string) => Promise<void>
  onHandoffChange: (text: string) => void
  onHandoffRegenerate: () => void
}

export function SessionView({
  conversation,
  state,
  agents,
  runtimes,
  selectedAgentId,
  selectedAgent,
  selectedRuntime,
  draft,
  sending,
  handoff,
  composerError,
  onDraftChange,
  onSend,
  onCancel,
  onDecide,
  onReconnect,
  onSuggest,
  onSelectAgent,
  onSelectModel,
  onAddAgent,
  onHandoffChange,
  onHandoffRegenerate,
}: SessionViewProps): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || !stickToBottom.current) return
    element.scrollTop = element.scrollHeight
  }, [state.turns, state.running])

  function onScroll(): void {
    const element = scroller.current
    if (!element) return
    const distance =
      element.scrollHeight - element.scrollTop - element.clientHeight
    stickToBottom.current = distance < 120
  }

  function suggest(text: string): void {
    onSuggest(text)
    stickToBottom.current = true
  }

  const permission = state.pendingPermissions[0]
  const queued = state.pendingPermissions.length - 1
  const permissionAgent = permission
    ? agents.find((agent) => agent.id === permission.agentId)
    : null
  const locked = state.running || sending
  const agentName = selectedAgent ? agentLabel(selectedAgent) : 'an agent'
  const lastUsage = [...state.turns].reverse().find((turn) => turn.usage)?.usage
  const lastTurn = state.turns[state.turns.length - 1]
  const exited =
    selectedRuntime?.status === 'exited' ||
    selectedRuntime?.status === 'unavailable'

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {exited ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-danger/25 bg-danger/[0.055] px-7 py-2.5">
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-danger">
            {selectedRuntime?.status === 'unavailable'
              ? 'Agent unavailable'
              : 'Agent exited'}
          </span>
          <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-muted">
            {selectedRuntime?.error ?? 'The transcript is preserved.'}
          </span>
          <button
            className="border border-line px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted transition-colors hover:border-line-strong hover:text-paper"
            onClick={onReconnect}
            type="button"
          >
            Reconnect
          </button>
        </div>
      ) : null}

      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={onScroll}
        ref={scroller}
      >
        <div className="mx-auto flex min-h-full w-full max-w-[780px] flex-col px-7">
          <Transcript
            agentName={agentName}
            onSuggest={suggest}
            running={state.running}
            turns={state.turns}
          />
        </div>
      </div>

      <footer className="shrink-0 border-t border-line/70 bg-[#151310]">
        <div className="mx-auto w-full max-w-[780px] px-7 pt-3.5 pb-2.5">
          {permission ? (
            <PermissionBar
              agentTitle={
                permissionAgent
                  ? agentLabel(permissionAgent)
                  : permission.agentId
              }
              onDecide={onDecide}
              queued={queued}
              request={permission.request}
            />
          ) : null}

          <Composer
            cancelling={state.cancelling}
            disabled={!selectedAgentId}
            draft={draft}
            handoffBar={
              handoff ? (
                <HandoffBar
                  edited={handoff.edited}
                  loading={handoff.loading}
                  locked={locked}
                  onChange={onHandoffChange}
                  onRegenerate={onHandoffRegenerate}
                  text={handoff.text}
                />
              ) : null
            }
            header={
              <AgentModelControl
                agents={agents}
                locked={locked}
                onAddAgent={onAddAgent}
                onSelectAgent={onSelectAgent}
                onSelectModel={onSelectModel}
                participantIds={conversation.bindings.map(
                  (binding) => binding.agentId,
                )}
                runtimes={runtimes}
                selectedAgentId={selectedAgentId}
              />
            }
            onCancel={onCancel}
            onDraftChange={onDraftChange}
            onSend={onSend}
            running={locked}
          />

          {composerError ? (
            <p className="mt-2 whitespace-pre-wrap font-mono text-[10.5px] leading-5 text-danger">
              {composerError}
            </p>
          ) : null}

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[9px] uppercase tracking-[0.13em] text-dim">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={
                    state.running
                      ? 'h-1.5 w-1.5 animate-pulse bg-ember'
                      : selectedAgent
                        ? selectedRuntime?.status === 'exited' ||
                          selectedRuntime?.status === 'unavailable'
                          ? 'h-1.5 w-1.5 bg-danger'
                          : 'h-1.5 w-1.5 bg-success'
                        : 'h-1.5 w-1.5 bg-line-strong'
                  }
                />
                {state.running
                  ? state.cancelling
                    ? 'stopping'
                    : 'working'
                  : selectedAgent
                    ? selectedRuntime?.status === 'exited' ||
                      selectedRuntime?.status === 'unavailable'
                      ? selectedRuntime.status
                      : 'ready'
                    : 'no agent'}
              </span>
              {selectedAgent ? (
                <span className="truncate text-dim/60">
                  {agentName}
                  {selectedAgent.version ? ` ${selectedAgent.version}` : ''}
                </span>
              ) : null}
              {lastUsage ? (
                <span className="text-dim/60">
                  {formatTokens(lastUsage.used)} / {formatTokens(lastUsage.size)}{' '}
                  context
                </span>
              ) : null}
              {!state.running &&
              lastTurn?.stopReason &&
              lastTurn.stopReason !== 'end_turn' ? (
                <span className="text-warning">
                  stopped · {lastTurn.stopReason.replaceAll('_', ' ')}
                </span>
              ) : null}
            </div>
            <span className="text-dim/60">
              {selectedRuntime?.protocolVersion
                ? `ACP v${selectedRuntime.protocolVersion}`
                : 'ACP'}{' '}
              · stdio
            </span>
          </div>
        </div>
      </footer>
    </div>
  )
}

function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(value)
}
