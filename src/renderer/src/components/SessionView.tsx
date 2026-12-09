import { useLayoutEffect, useRef, type JSX } from 'react'
import type { AgentExit, ConnectResult } from '../../../shared/types'
import type { SessionState } from '../state/session'
import { Composer } from './Composer'
import { PermissionBar } from './PermissionBar'
import { Transcript } from './Transcript'

type SessionViewProps = {
  connection: ConnectResult
  state: SessionState
  phase: 'connected' | 'exited'
  exit: AgentExit | null
  draft: string
  onDraftChange: (value: string) => void
  onSend: () => void
  onCancel: () => void
  onDecide: (requestId: string, optionId: string | null) => void
  onReconnect: () => void
  onSuggest: (text: string) => void
}

export function SessionView({
  connection,
  state,
  phase,
  exit,
  draft,
  onDraftChange,
  onSend,
  onCancel,
  onDecide,
  onReconnect,
  onSuggest,
}: SessionViewProps): JSX.Element {
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  useLayoutEffect(() => {
    const element = scroller.current
    if (!element || !stickToBottom.current) return
    element.scrollTop = element.scrollHeight
  }, [state.entries, state.running])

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
  const connected = phase === 'connected'
  const agentName = connection.agent.title

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {phase === 'exited' ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-danger/25 bg-danger/[0.055] px-7 py-2.5">
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-danger">
            Agent exited
            {exit?.code !== null && exit?.code !== undefined
              ? ` · code ${exit.code}`
              : exit?.signal
                ? ` · ${exit.signal}`
                : ''}
          </span>
          <span className="font-mono text-[10px] text-muted">
            The transcript is preserved.
          </span>
          <button
            className="border border-line px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted transition-colors hover:border-line-strong hover:text-paper"
            onClick={onReconnect}
            type="button"
          >
            Start again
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
            entries={state.entries}
            onSuggest={suggest}
          />
        </div>
      </div>

      <footer className="shrink-0 border-t border-line/70 bg-[#151310]">
        <div className="mx-auto w-full max-w-[780px] px-7 pt-3.5 pb-2.5">
          {permission ? (
            <PermissionBar
              onDecide={onDecide}
              queued={queued}
              request={permission}
            />
          ) : null}

          <Composer
            cancelling={state.cancelling}
            disabled={!connected}
            draft={draft}
            onCancel={onCancel}
            onDraftChange={onDraftChange}
            onSend={onSend}
            running={state.running}
          />

          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[9px] uppercase tracking-[0.13em] text-dim">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={
                    state.running
                      ? 'h-1.5 w-1.5 animate-pulse bg-ember'
                      : connected
                        ? 'h-1.5 w-1.5 bg-success'
                        : 'h-1.5 w-1.5 bg-danger'
                  }
                />
                {state.running
                  ? state.cancelling
                    ? 'stopping'
                    : 'working'
                  : connected
                    ? 'ready'
                    : 'disconnected'}
              </span>
              <span className="text-dim/60">
                {agentName} {connection.agent.version}
              </span>
              {state.usage ? (
                <span className="text-dim/60">
                  {formatTokens(state.usage.used)} / {formatTokens(state.usage.size)}{' '}
                  context
                </span>
              ) : null}
              {state.stopReason && state.stopReason !== 'end_turn' ? (
                <span className="text-warning">
                  stopped · {state.stopReason.replaceAll('_', ' ')}
                </span>
              ) : null}
            </div>
            <span className="text-dim/60">ACP v{connection.protocolVersion} · stdio</span>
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
