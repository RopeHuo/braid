import type { JSX } from 'react'
import { Mark } from './Mark'

type TitleBarProps = {
  platform: string
  version: string
  workspace: string | null
  sessionActive: boolean
  onCloseSession: () => void
}

export function TitleBar({
  platform,
  version,
  workspace,
  sessionActive,
  onCloseSession,
}: TitleBarProps): JSX.Element {
  return (
    <header
      className="drag-region flex h-[52px] shrink-0 items-center gap-3 border-b border-line/70 pr-4"
      style={{ paddingLeft: platform === 'darwin' ? 92 : 20 }}
    >
      <Mark className="shrink-0 text-paper" size={22} />
      <span className="font-mono text-[13px] font-semibold tracking-[-0.02em] text-paper">
        braid
      </span>
      <span className="font-mono text-[9px] tracking-[0.08em] text-dim">
        {version}
      </span>

      {workspace ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-line" />
          <span
            className="min-w-0 truncate font-mono text-[10.5px] text-muted"
            title={workspace}
          >
            {workspace}
          </span>
        </>
      ) : null}

      <div className="no-drag ml-auto flex items-center gap-3">
        {sessionActive ? (
          <button
            className="border border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-muted transition-colors hover:border-line-strong hover:text-paper"
            onClick={onCloseSession}
            type="button"
          >
            Close session
          </button>
        ) : (
          <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-dim">
            Local · ACP
          </span>
        )}
      </div>
    </header>
  )
}
