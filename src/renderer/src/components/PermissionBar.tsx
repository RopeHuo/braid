import type { JSX } from 'react'
import type { PermissionPrompt } from '../../../shared/types'

type PermissionBarProps = {
  request: PermissionPrompt
  queued: number
  agentTitle: string
  onDecide: (requestId: string, optionId: string | null) => void
}

export function PermissionBar({
  request,
  queued,
  agentTitle,
  onDecide,
}: PermissionBarProps): JSX.Element {
  const title = request.toolCall.title ?? 'Tool call'
  const kind = request.toolCall.kind ?? 'tool'
  const hasReject = request.options.some((option) =>
    option.kind.startsWith('reject'),
  )

  return (
    <section className="mb-3 overflow-hidden rounded-xl border border-ember/40 bg-ember/[0.055]">
      <div className="flex items-baseline justify-between gap-4 border-b border-ember/20 px-4 py-2">
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-ember">
          Permission required
        </span>
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-ember/60">
          {agentTitle} · {kind}
          {queued > 0 ? ` · ${queued} more` : ''}
        </span>
      </div>
      <div className="px-4 py-3">
        <p className="mb-3 text-[13px] leading-5 text-paper">{title}</p>
        <div className="flex flex-wrap gap-2">
          {request.options.map((option) => {
            const allow = option.kind.startsWith('allow')
            return (
              <button
                className={
                  allow
                    ? 'rounded-md border border-ember/60 bg-ember px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-on-ember transition-colors hover:bg-ember-hover'
                    : 'rounded-md border border-line px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted transition-colors hover:border-line-strong hover:text-paper'
                }
                key={option.optionId}
                onClick={() => onDecide(request.requestId, option.optionId)}
                type="button"
              >
                {option.name}
              </button>
            )
          })}
          {hasReject ? null : (
            <button
              className="ml-auto px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.1em] text-dim transition-colors hover:text-muted"
              onClick={() => onDecide(request.requestId, null)}
              type="button"
            >
              Deny
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
