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
  onSelectThinking: (level: string) => void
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
  onSelectThinking,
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
            className="rounded-md border border-line px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted transition-colors hover:border-line-strong hover:text-paper"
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

      <footer className="shrink-0 border-t border-line/70 bg-footer">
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
                onSelectThinking={onSelectThinking}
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
        </div>
      </footer>
    </div>
  )
}
