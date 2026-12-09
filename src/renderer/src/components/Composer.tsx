import {
  useEffect,
  useRef,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

type ComposerProps = {
  draft: string
  running: boolean
  cancelling: boolean
  disabled: boolean
  header?: ReactNode
  handoffBar?: ReactNode
  onDraftChange: (value: string) => void
  onSend: () => void
  onCancel: () => void
}

export function Composer({
  draft,
  running,
  cancelling,
  disabled,
  header,
  handoffBar,
  onDraftChange,
  onSend,
  onCancel,
}: ComposerProps): JSX.Element {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const canSend = !running && !disabled && draft.trim().length > 0

  useEffect(() => {
    if (!running && !disabled) textarea.current?.focus()
  }, [running, disabled])

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || event.shiftKey) return
    if (event.nativeEvent.isComposing) return
    event.preventDefault()
    if (canSend) onSend()
  }

  return (
    <div className="border border-line bg-panel/40 transition-colors focus-within:border-line-strong">
      {header ? (
        <div className="flex min-h-[30px] items-center gap-2 border-b border-line/60 px-2 py-1">
          {header}
        </div>
      ) : null}
      {handoffBar}

      <div className="flex items-end gap-3 px-4 pt-3.5 pb-2">
        <textarea
          aria-label="Message"
          className="max-h-44 min-h-[52px] w-full resize-none bg-transparent text-[14.5px] leading-6 text-paper outline-none placeholder:text-dim/60 field-sizing-content"
          disabled={disabled}
          onChange={(event) => onDraftChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={
            disabled
              ? 'Choose an agent to continue.'
              : running
                ? 'Agent is working…'
                : 'Describe what you want done.'
          }
          ref={textarea}
          rows={2}
          spellCheck={false}
          value={draft}
        />
        {running ? (
          <button
            className="mb-1 shrink-0 border border-ember/50 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ember transition-colors hover:border-ember hover:bg-ember/10 disabled:cursor-wait disabled:opacity-60"
            disabled={cancelling}
            onClick={onCancel}
            type="button"
          >
            {cancelling ? 'Stopping…' : 'Stop'}
          </button>
        ) : (
          <button
            className="mb-1 shrink-0 bg-paper px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-ink transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-line disabled:text-dim"
            disabled={!canSend}
            onClick={onSend}
            type="button"
          >
            Send
          </button>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-line/60 px-4 py-1.5 font-mono text-[9px] uppercase tracking-[0.13em] text-dim">
        <span>Enter to send · Shift+Enter for a new line</span>
        <span>{draft.length > 0 ? `${draft.length} chars` : 'ACP'}</span>
      </div>
    </div>
  )
}
