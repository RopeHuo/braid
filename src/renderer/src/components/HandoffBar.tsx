import { useState, type JSX } from 'react'

type HandoffBarProps = {
  text: string
  edited: boolean
  loading: boolean
  locked: boolean
  onChange: (text: string) => void
  onRegenerate: () => void
}

export function HandoffBar({
  text,
  edited,
  loading,
  locked,
  onChange,
  onRegenerate,
}: HandoffBarProps): JSX.Element {
  const [open, setOpen] = useState(false)

  if (loading) {
    return (
      <div className="border-t border-line/60 px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-dim">
        Handoff · preparing…
      </div>
    )
  }

  return (
    <div className="border-t border-line/60">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-dim">
          Handoff
        </span>
        <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-dim/60">
          {edited ? 'edited' : 'generated'}
        </span>
        <button
          className="ml-auto px-1 font-mono text-[9px] uppercase tracking-[0.12em] text-muted transition-colors hover:text-paper disabled:text-dim"
          disabled={locked}
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          {open ? 'Close' : 'Review'}
        </button>
      </div>

      {open ? (
        <div className="px-3 pb-3">
          <textarea
            className="h-40 w-full resize-y rounded-lg border border-line bg-ink/60 p-2.5 font-mono text-[11px] leading-5 text-muted outline-none focus:border-line-strong"
            disabled={locked}
            onChange={(event) => onChange(event.target.value)}
            spellCheck={false}
            value={text}
          />
          <div className="mt-1.5 flex items-center justify-between gap-3">
            <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-dim">
              Sent with the next message
            </p>
            <button
              className="font-mono text-[9px] uppercase tracking-[0.12em] text-dim transition-colors hover:text-muted disabled:text-dim/50"
              disabled={locked}
              onClick={onRegenerate}
              type="button"
            >
              Regenerate
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
