import type { JSX } from 'react'
import type { UpdateStatus } from '../../../shared/types'

type UpdateFooterProps = {
  status: UpdateStatus
  onCheck: () => void
  onInstall: () => void
}

const actionClass =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left font-mono text-[9px] uppercase tracking-[0.12em] text-dim transition-colors hover:bg-panel/50 hover:text-muted'

export function UpdateFooter({
  status,
  onCheck,
  onInstall,
}: UpdateFooterProps): JSX.Element {
  return (
    <div
      aria-live="polite"
      className="shrink-0 border-t border-line/60 px-2 py-2"
    >
      {renderStatus(status, onCheck, onInstall)}
    </div>
  )
}

function renderStatus(
  status: UpdateStatus,
  onCheck: () => void,
  onInstall: () => void,
): JSX.Element {
  switch (status.state) {
    case 'checking':
      return (
        <div className={`${actionClass} cursor-default hover:bg-transparent`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse bg-muted" />
          <span>Checking for updates…</span>
        </div>
      )

    case 'available':
      return (
        <div className={`${actionClass} cursor-default hover:bg-transparent`}>
          <span aria-hidden="true" className="h-1.5 w-1.5 bg-ember" />
          <span className="truncate">
            {status.version ? `Update ${status.version} available` : 'Update available'}
          </span>
        </div>
      )

    case 'downloading': {
      const label =
        status.phase === 'apply'
          ? 'Preparing update'
          : status.version
            ? `Downloading ${status.version}`
            : 'Downloading update'
      return (
        <div className="px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2 font-mono text-[9px] uppercase tracking-[0.12em] text-dim">
            <span className="truncate">{label}</span>
            <span className="tabular-nums">{status.percent}%</span>
          </div>
          <div className="mt-1.5 h-px overflow-hidden bg-line">
            <div
              className="h-px bg-ember transition-[width] duration-300"
              style={{ width: `${status.percent}%` }}
            />
          </div>
        </div>
      )
    }

    case 'downloaded':
      return (
        <button
          className={`${actionClass} text-ember hover:text-ember`}
          onClick={onInstall}
          type="button"
        >
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 bg-ember" />
          <span className="truncate">
            {status.version ? `Restart to update ${status.version}` : 'Restart to update'}
          </span>
        </button>
      )

    case 'not-available':
      return (
        <button className={actionClass} onClick={onCheck} type="button">
          <span aria-hidden="true" className="text-success">✓</span>
          <span>Up to date</span>
        </button>
      )

    case 'error':
      return (
        <button
          className={`${actionClass} text-danger hover:text-danger`}
          onClick={onCheck}
          title={status.message}
          type="button"
        >
          <span aria-hidden="true">!</span>
          <span className="truncate">Update failed · Retry</span>
        </button>
      )

    case 'idle':
      return (
        <button className={actionClass} onClick={onCheck} type="button">
          <span aria-hidden="true">↻</span>
          <span>Check for updates</span>
        </button>
      )
  }
}
