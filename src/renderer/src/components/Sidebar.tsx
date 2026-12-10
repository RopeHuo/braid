import { useMemo, type JSX } from 'react'
import type { ConversationSummary, UpdateStatus } from '../../../shared/types'
import { relativeTime } from '../lib/time'
import { Mark } from './Mark'
import { UpdateFooter } from './UpdateFooter'

type SidebarProps = {
  conversations: ConversationSummary[]
  activeId: string | null
  runningIds: Set<string>
  platform: string
  canUpdate: boolean
  update: UpdateStatus
  onOpen: (id: string) => void
  onNew: () => void
  onCheckUpdates: () => void
  onInstallUpdate: () => void
}

export function Sidebar({
  conversations,
  activeId,
  runningIds,
  platform,
  canUpdate,
  update,
  onOpen,
  onNew,
  onCheckUpdates,
  onInstallUpdate,
}: SidebarProps): JSX.Element {
  const groups = useMemo(() => {
    const map = new Map<string, ConversationSummary[]>()
    for (const conversation of conversations) {
      const list = map.get(conversation.workspace) ?? []
      list.push(conversation)
      map.set(conversation.workspace, list)
    }
    return [...map.entries()].sort((a, b) => {
      const left = a[1][0]?.updatedAt ?? ''
      const right = b[1][0]?.updatedAt ?? ''
      return right.localeCompare(left)
    })
  }, [conversations])

  return (
    <aside className="flex w-[248px] shrink-0 flex-col border-r border-line/70 bg-rail">
      <div
        className="drag-region flex h-[52px] shrink-0 items-center gap-2 border-b border-line/60 pr-2.5"
        style={{ paddingLeft: platform === 'darwin' ? 92 : 16 }}
      >
        <Mark className="shrink-0 text-paper" size={18} />
        <span className="font-mono text-[12px] font-semibold tracking-[-0.02em] text-paper">
          braid
        </span>
        <button
          aria-label="New conversation"
          className="no-drag ml-auto flex h-6 w-6 items-center justify-center rounded-md border border-line font-mono text-[13px] text-muted transition-colors hover:border-line-strong hover:text-paper"
          onClick={onNew}
          title="New conversation"
          type="button"
        >
          +
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {groups.length === 0 ? (
          <p className="px-2.5 py-3 text-[12px] leading-5 text-dim">
            No conversations yet.
          </p>
        ) : (
          groups.map(([workspace, items]) => (
            <section className="mb-4" key={workspace}>
              {groups.length > 1 ? (
                <p
                  className="mb-1 truncate px-2.5 font-mono text-[9px] uppercase tracking-[0.12em] text-dim/70"
                  title={workspace}
                >
                  {workspaceLabel(workspace)}
                </p>
              ) : null}
              {items.map((conversation) => {
                const running = runningIds.has(conversation.id)
                return (
                  <div
                    className={`mb-0.5 rounded-lg transition-colors ${
                      activeId === conversation.id
                        ? 'bg-panel'
                        : 'hover:bg-panel/50'
                    }`}
                    key={conversation.id}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      void window.braid
                        .showConversationMenu(conversation.id)
                        .catch(() => undefined)
                    }}
                  >
                    <button
                      className="w-full px-2.5 py-2 text-left"
                      onClick={() => onOpen(conversation.id)}
                      type="button"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 ${
                            running ? 'animate-pulse bg-ember' : 'bg-line-strong'
                          }`}
                        />
                        <span className="truncate text-[12.5px] leading-5 text-paper">
                          {conversation.title}
                        </span>
                      </div>
                      {conversation.turnCount > 0 ? (
                        <div className="mt-0.5 pl-3.5 font-mono text-[9px] uppercase tracking-[0.1em] text-dim">
                          {relativeTime(conversation.updatedAt)}
                        </div>
                      ) : null}
                    </button>
                  </div>
                )
              })}
            </section>
          ))
        )}
      </div>

      {canUpdate ? (
        <UpdateFooter
          onCheck={onCheckUpdates}
          onInstall={onInstallUpdate}
          status={update}
        />
      ) : null}
    </aside>
  )
}

function workspaceLabel(workspace: string): string {
  const parts = workspace.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? workspace
}
