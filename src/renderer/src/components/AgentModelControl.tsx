import { useState, type FormEvent, type JSX, type ReactNode } from 'react'
import type {
  AgentProfile,
  AgentRuntime,
  ModelOption,
} from '../../../shared/types'
import { agentLabel, modelLabel, statusClass } from '../lib/agents'

type AgentModelControlProps = {
  agents: AgentProfile[]
  participantIds: string[]
  runtimes: AgentRuntime[]
  selectedAgentId: string | null
  locked: boolean
  onSelectAgent: (agentId: string) => void
  onSelectModel: (modelId: string) => void
  onSelectThinking: (level: string) => void
  onAddAgent: (command: string) => Promise<void>
}

type Menu = 'agent' | 'model' | 'thinking' | null

export function AgentModelControl({
  agents,
  participantIds,
  runtimes,
  selectedAgentId,
  locked,
  onSelectAgent,
  onSelectModel,
  onSelectThinking,
  onAddAgent,
}: AgentModelControlProps): JSX.Element {
  const [menu, setMenu] = useState<Menu>(null)
  const [adding, setAdding] = useState(false)
  const [command, setCommand] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const selected = agents.find((agent) => agent.id === selectedAgentId) ?? null
  const runtime =
    runtimes.find((item) => item.agentId === selectedAgentId) ?? null
  const participants = new Set(participantIds)
  const inConversation = agents.filter((agent) => participants.has(agent.id))
  const others = agents.filter((agent) => !participants.has(agent.id))

  function toggle(next: Exclude<Menu, null>): void {
    if (locked) return
    setMenu((current) => (current === next ? null : next))
    setError(null)
    setAdding(false)
  }

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const value = command.trim()
    if (!value || busy) return
    setBusy(true)
    setError(null)
    try {
      await onAddAgent(value)
      setCommand('')
      setAdding(false)
      setMenu(null)
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="relative min-w-0">
        <button
          className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-panel/60 hover:text-paper disabled:hover:bg-transparent disabled:hover:text-muted"
          disabled={locked}
          onClick={() => toggle('agent')}
          type="button"
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 ${statusClass(runtime?.status)}`}
          />
          <span className="max-w-[170px] truncate">
            {selected ? agentLabel(selected) : 'Select agent'}
          </span>
          <span aria-hidden="true" className="text-dim">
            ▾
          </span>
        </button>

        {menu === 'agent' ? (
          <>
            <div
              className="fixed inset-0 z-20"
              onClick={() => setMenu(null)}
            />
            <div className="absolute bottom-full left-0 z-30 mb-2 w-[310px] rounded-xl border border-line bg-panel shadow-2xl">
              {inConversation.length > 0 ? (
                <Section label="In this conversation">
                  {inConversation.map((agent) => (
                    <AgentItem
                      agent={agent}
                      disabled={locked}
                      key={agent.id}
                      onSelect={() => {
                        onSelectAgent(agent.id)
                        setMenu(null)
                      }}
                      runtime={runtimes.find((item) => item.agentId === agent.id)}
                      selected={agent.id === selectedAgentId}
                    />
                  ))}
                </Section>
              ) : null}

              {others.length > 0 ? (
                <Section label="Add to this conversation">
                  {others.map((agent) => (
                    <AgentItem
                      agent={agent}
                      disabled={locked}
                      key={agent.id}
                      onSelect={() => {
                        onSelectAgent(agent.id)
                        setMenu(null)
                      }}
                      runtime={runtimes.find((item) => item.agentId === agent.id)}
                      selected={agent.id === selectedAgentId}
                    />
                  ))}
                </Section>
              ) : null}

              {agents.length === 0 ? (
                <p className="px-3 py-3 text-[12px] leading-5 text-dim">
                  No agents yet. Add an ACP command below.
                </p>
              ) : null}

              <div className="border-t border-line/70 p-2">
                {adding ? (
                  <form onSubmit={(event) => void submit(event)}>
                    <input
                      autoFocus
                      className="w-full rounded-md border border-line bg-transparent px-2 py-1.5 font-mono text-[11px] text-paper outline-none placeholder:text-dim/60 focus:border-line-strong"
                      disabled={busy}
                      onChange={(event) => setCommand(event.target.value)}
                      placeholder="opencode acp"
                      spellCheck={false}
                      value={command}
                    />
                    <div className="mt-1.5 flex items-center gap-2">
                      <button
                        className="rounded-md bg-paper px-2.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-ink disabled:bg-line disabled:text-dim"
                        disabled={busy || !command.trim()}
                        type="submit"
                      >
                        {busy ? 'Connecting…' : 'Add'}
                      </button>
                      <button
                        className="rounded-md px-1.5 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-dim hover:bg-panel hover:text-muted"
                        onClick={() => {
                          setAdding(false)
                          setError(null)
                        }}
                        type="button"
                      >
                        Cancel
                      </button>
                    </div>
                    {error ? (
                      <p className="mt-1.5 font-mono text-[10px] leading-4 text-danger">
                        {error}
                      </p>
                    ) : null}
                  </form>
                ) : (
                  <button
                    className="w-full rounded-md px-2 py-1 text-left font-mono text-[10px] uppercase tracking-[0.12em] text-dim transition-colors hover:bg-panel hover:text-paper disabled:hover:bg-transparent disabled:hover:text-dim"
                    disabled={locked}
                    onClick={() => setAdding(true)}
                    type="button"
                  >
                    + Add agent command
                  </button>
                )}
              </div>
            </div>
          </>
        ) : null}
      </div>

      {runtime && runtime.models.length > 0 ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-line" />

          <div className="relative min-w-0">
            <button
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-panel/60 hover:text-paper disabled:hover:bg-transparent disabled:hover:text-muted"
              disabled={locked}
              onClick={() => toggle('model')}
              type="button"
            >
              <span className="max-w-[190px] truncate">{modelLabel(runtime)}</span>
              <span aria-hidden="true" className="text-dim">
                ▾
              </span>
            </button>

            {menu === 'model' ? (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setMenu(null)}
                />
                <div className="absolute bottom-full left-0 z-30 mb-2 max-h-[340px] w-[320px] overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl">
                  {groupModels(runtime.models).map(([label, models]) => (
                    <Section key={label} label={label}>
                      {models.map((model) => (
                        <button
                          className="flex w-full items-baseline gap-2 rounded-md px-3 py-1.5 text-left transition-colors hover:bg-panel disabled:hover:bg-transparent"
                          disabled={locked}
                          key={model.value}
                          onClick={() => {
                            onSelectModel(model.value)
                            setMenu(null)
                          }}
                          type="button"
                        >
                          <span className="w-3 shrink-0 font-mono text-[10px] text-ember">
                            {model.value === runtime.modelId ? '✓' : ''}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12px] text-paper">
                              {model.name}
                            </span>
                            {model.description ? (
                              <span className="mt-0.5 block truncate font-mono text-[9.5px] text-dim">
                                {model.description}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      ))}
                    </Section>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </>
      ) : null}

      {runtime && runtime.thinkingOptions.length > 0 ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-line" />

          <div className="relative min-w-0">
            <button
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-panel/60 hover:text-paper disabled:hover:bg-transparent disabled:hover:text-muted"
              disabled={locked}
              onClick={() => toggle('thinking')}
              type="button"
            >
              <span className="max-w-[170px] truncate">
                {thinkingLabel(runtime)}
              </span>
              <span aria-hidden="true" className="text-dim">
                ▾
              </span>
            </button>

            {menu === 'thinking' ? (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setMenu(null)}
                />
                <div className="absolute bottom-full left-0 z-30 mb-2 max-h-[340px] w-[300px] overflow-y-auto rounded-xl border border-line bg-panel shadow-2xl">
                  <Section label="Thinking">
                    {runtime.thinkingOptions.map((option) => (
                      <button
                        className="flex w-full items-baseline gap-2 rounded-md px-3 py-1.5 text-left transition-colors hover:bg-panel disabled:hover:bg-transparent"
                        disabled={locked}
                        key={option.value}
                        onClick={() => {
                          onSelectThinking(option.value)
                          setMenu(null)
                        }}
                        type="button"
                      >
                        <span className="w-3 shrink-0 font-mono text-[10px] text-ember">
                          {option.value === runtime.thinkingLevel ? '✓' : ''}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[12px] text-paper">
                            {option.name}
                          </span>
                          {option.description ? (
                            <span className="mt-0.5 block truncate font-mono text-[9.5px] text-dim">
                              {option.description}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    ))}
                  </Section>
                </div>
              </>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  )
}

function thinkingLabel(runtime: AgentRuntime): string {
  return (
    runtime.thinkingOptions.find(
      (option) => option.value === runtime.thinkingLevel,
    )?.name ??
    runtime.thinkingLevel ??
    'Thinking'
  )
}

function Section({
  label,
  children,
}: {
  label: string
  children: ReactNode
}): JSX.Element {
  return (
    <section className="px-1 py-1.5">
      <p className="px-3 py-1 font-mono text-[8.5px] uppercase tracking-[0.16em] text-dim/70">
        {label}
      </p>
      {children}
    </section>
  )
}

function AgentItem({
  agent,
  runtime,
  selected,
  disabled,
  onSelect,
}: {
  agent: AgentProfile
  runtime: AgentRuntime | undefined
  selected: boolean
  disabled: boolean
  onSelect: () => void
}): JSX.Element {
  return (
    <button
      className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left transition-colors hover:bg-panel disabled:hover:bg-transparent"
      disabled={disabled}
      onClick={onSelect}
      type="button"
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 ${statusClass(runtime?.status)}`}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] text-paper">
          {agentLabel(agent)}
        </span>
        <span className="mt-0.5 block truncate font-mono text-[9px] text-dim">
          {agent.command}
        </span>
      </span>
      {selected ? (
        <span className="shrink-0 font-mono text-[10px] text-ember">✓</span>
      ) : runtime?.status === 'unavailable' || runtime?.status === 'exited' ? (
        <span className="shrink-0 font-mono text-[8.5px] uppercase tracking-[0.1em] text-danger">
          {runtime.status}
        </span>
      ) : null}
    </button>
  )
}

function groupModels(models: ModelOption[]): Array<[string, ModelOption[]]> {
  const groups = new Map<string, ModelOption[]>()
  for (const model of models) {
    const key = model.group ?? 'Models'
    const list = groups.get(key) ?? []
    list.push(model)
    groups.set(key, list)
  }
  return [...groups.entries()]
}

function errorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown error'
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
}
