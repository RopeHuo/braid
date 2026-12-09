import type { JSX } from 'react'
import { Mark } from './Mark'

type TitleBarProps = {
  platform: string
  version: string
  workspace: string | null
  title: string | null
}

export function TitleBar({
  platform,
  version,
  workspace,
  title,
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

      {title ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-line" />
          <span className="min-w-0 max-w-[34vw] truncate text-[12px] text-muted">
            {title}
          </span>
        </>
      ) : null}

      <div className="no-drag ml-auto flex min-w-0 items-center gap-3">
        {workspace ? (
          <span
            className="max-w-[46vw] truncate font-mono text-[10px] text-dim"
            title={workspace}
          >
            {workspace}
          </span>
        ) : (
          <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-dim">
            Local · ACP
          </span>
        )}
      </div>
    </header>
  )
}
