import { useState, type FormEvent, type JSX } from 'react'
import { Mark } from './Mark'

type StartScreenProps = {
  command: string
  cwd: string
  connecting: boolean
  error: string | null
  exitNotice: string | null
  onCommandChange: (value: string) => void
  onCwdChange: (value: string) => void
  onBrowse: () => void
  onConnect: () => void
}

export function StartScreen({
  command,
  cwd,
  connecting,
  error,
  exitNotice,
  onCommandChange,
  onCwdChange,
  onBrowse,
  onConnect,
}: StartScreenProps): JSX.Element {
  const [showAdvanced, setShowAdvanced] = useState(false)

  function submit(event: FormEvent): void {
    event.preventDefault()
    if (!connecting) onConnect()
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[620px] flex-1 flex-col justify-center px-8 pb-24 pt-16">
        <Mark className="mb-8 text-paper" size={40} />

        <p className="mb-3 font-mono text-[11px] uppercase tracking-[0.22em] text-dim">
          FIG. 01 — CONNECTION
        </p>
        <h1 className="text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] text-paper">
          One surface for all
          <br />
          your coding agents.
        </h1>
        <p className="mt-4 max-w-[44ch] text-[14px] leading-6 text-muted">
          Braid is an ACP client. It launches the agent, renders the turn, and
          keeps the permissions in your hands.
        </p>

        <form className="mt-12" onSubmit={submit}>
          <div className="mb-7">
            <label
              className="mb-2.5 block font-mono text-[10px] uppercase tracking-[0.18em] text-dim"
              htmlFor="workspace"
            >
              Workspace
            </label>
            <div className="flex gap-2">
              <input
                autoComplete="off"
                className="min-w-0 flex-1 border border-line bg-transparent px-3.5 py-3 font-mono text-[12.5px] text-paper outline-none transition-colors placeholder:text-dim/60 focus:border-line-strong"
                id="workspace"
                onChange={(event) => onCwdChange(event.target.value)}
                placeholder="/absolute/path/to/a/project"
                spellCheck={false}
                value={cwd}
              />
              <button
                className="border border-line px-4 font-mono text-[11px] uppercase tracking-[0.1em] text-muted transition-colors hover:border-line-strong hover:text-paper"
                onClick={onBrowse}
                type="button"
              >
                Choose
              </button>
            </div>
          </div>

          <div className="mb-7">
            <div className="mb-2.5 flex items-baseline justify-between gap-4">
              <label
                className="block font-mono text-[10px] uppercase tracking-[0.18em] text-dim"
                htmlFor="agent"
              >
                Agent command
              </label>
              <button
                className="font-mono text-[10px] uppercase tracking-[0.12em] text-dim transition-colors hover:text-muted"
                onClick={() => setShowAdvanced((value) => !value)}
                type="button"
              >
                {showAdvanced ? 'Hide' : 'Edit'}
              </button>
            </div>
            {showAdvanced ? (
              <input
                autoComplete="off"
                className="w-full border border-line bg-transparent px-3.5 py-3 font-mono text-[12.5px] text-paper outline-none transition-colors placeholder:text-dim/60 focus:border-line-strong"
                id="agent"
                onChange={(event) => onCommandChange(event.target.value)}
                placeholder="opencode acp"
                spellCheck={false}
                value={command}
              />
            ) : (
              <div className="flex items-center gap-3 border border-line px-3.5 py-3">
                <span className="font-mono text-[12.5px] text-paper">{command}</span>
                <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.12em] text-dim">
                  ACP · stdio
                </span>
              </div>
            )}
          </div>

          {exitNotice ? (
            <p className="mb-5 border-l border-danger pl-3 font-mono text-[11.5px] leading-5 text-danger">
              {exitNotice}
            </p>
          ) : null}

          {error ? (
            <p className="mb-5 whitespace-pre-wrap border-l border-danger pl-3 font-mono text-[11.5px] leading-5 text-danger">
              {error}
            </p>
          ) : null}

          <button
            className="group flex w-full items-center justify-between bg-ember px-5 py-3.5 text-left text-[13px] font-semibold text-ink transition-colors hover:bg-[#ff815d] disabled:cursor-wait disabled:opacity-60"
            disabled={connecting || !cwd.trim() || !command.trim()}
            type="submit"
          >
            <span>{connecting ? 'Connecting…' : 'Connect'}</span>
            <span
              aria-hidden="true"
              className="font-mono text-[15px] transition-transform group-hover:translate-x-0.5"
            >
              →
            </span>
          </button>
        </form>

        <div className="mt-12 flex items-center gap-3 font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
          <span className="h-px flex-1 bg-line" />
          Local process · ACP v1 · nothing proxied
          <span className="h-px flex-1 bg-line" />
        </div>
      </div>
    </main>
  )
}
