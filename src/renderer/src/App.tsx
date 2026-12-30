import { useEffect, useReducer, useRef, useState, type JSX } from 'react'
import type {
  AgentProfile,
  AgentRuntime,
  Bootstrap,
  ConversationSummary,
  ConversationView,
  StoredBinding,
  UpdateStatus,
} from '../../shared/types'
import { SessionView, type HandoffState } from './components/SessionView'
import { Sidebar } from './components/Sidebar'
import { StartScreen } from './components/StartScreen'
import { TopBar } from './components/TopBar'
import {
  conversationReducer,
  initialConversationState,
  replayTurn,
} from './state/conversation'

const DEFAULT_COMMAND = 'opencode acp'

export default function App(): JSX.Element {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null)
  const [ready, setReady] = useState(false)
  const [agents, setAgents] = useState<AgentProfile[]>([])
  const [summaries, setSummaries] = useState<ConversationSummary[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [view, setView] = useState<ConversationView | null>(null)
  const [state, dispatch] = useReducer(
    conversationReducer,
    initialConversationState,
  )
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set())
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [handoff, setHandoff] = useState<HandoffState | null>(null)
  const [composerError, setComposerError] = useState<string | null>(null)
  const [showStart, setShowStart] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [command, setCommand] = useState(DEFAULT_COMMAND)
  const [cwd, setCwd] = useState('')
  const [update, setUpdate] = useState<UpdateStatus>({ state: 'idle' })

  const activeIdRef = useRef<string | null>(null)
  const selectedAgentIdRef = useRef<string | null>(null)
  const handoffRef = useRef<HandoffState | null>(null)
  const handoffToken = useRef(0)
  const sendToken = useRef(0)

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    selectedAgentIdRef.current = selectedAgentId
  }, [selectedAgentId])

  useEffect(() => {
    handoffRef.current = handoff
  }, [handoff])

  useEffect(() => {
    let live = true
    Promise.all([
      window.braid.bootstrap(),
      window.braid.listAgents(),
      window.braid.listConversations(),
    ])
      .then(([info, agentList, conversations]) => {
        if (!live) return
        setBootstrap(info)
        setAgents(agentList)
        setSummaries(conversations)
        setCwd(localStorage.getItem('braid.cwd') ?? info.home)
        const savedCommand = localStorage.getItem('braid.command')
        if (savedCommand) setCommand(savedCommand)

        const first = conversations[0]
        if (first) {
          void openConversation(first.id).finally(() => {
            if (live) setReady(true)
          })
        } else {
          setReady(true)
          setShowStart(true)
        }
      })
      .catch(() => {
        if (!live) return
        setBootstrap({
          home: '',
          platform: 'darwin',
          version: '0.1.0',
          canUpdate: false,
        })
        setReady(true)
        setShowStart(true)
      })

    return () => {
      live = false
    }
    // Runs once on mount; openConversation only uses stable setters and window APIs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    let live = true
    const unsubscribe = window.braid.onUpdate((next) => {
      if (live) setUpdate(next)
    })
    void window.braid
      .getUpdateStatus()
      .then((next) => {
        if (live) setUpdate(next)
      })
      .catch(() => undefined)

    return () => {
      live = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const unsubscribe = window.braid.onEvent((event) => {
      switch (event.type) {
        case 'new-conversation':
          startNew()
          break

        case 'open-conversation':
          void openConversation(event.conversationId)
          break

        case 'conversation-updated':
          setSummaries((current) => upsertSummary(current, event.summary))
          setView((current) => {
            if (!current || current.conversation.id !== event.summary.id) {
              return current
            }
            return {
              ...current,
              conversation: {
                ...current.conversation,
                title: event.summary.title,
                updatedAt: event.summary.updatedAt,
                lastAgentId: event.summary.lastAgentId,
              },
            }
          })
          break

        case 'conversation-deleted':
          setSummaries((current) =>
            current.filter((item) => item.id !== event.conversationId),
          )
          if (activeIdRef.current === event.conversationId) {
            closeActive()
            setShowStart(true)
          }
          break

        case 'turn-started':
          setRunningIds((current) => {
            const next = new Set(current)
            next.add(event.conversationId)
            return next
          })
          if (activeIdRef.current === event.conversationId) {
            dispatch({ type: 'turn-started', turn: event.turn })
            setSending(false)
            setComposerError(null)
          }
          break

        case 'turn-update':
          if (activeIdRef.current === event.conversationId) {
            dispatch({
              type: 'turn-update',
              turnId: event.turnId,
              update: event.update,
            })
          }
          break

        case 'turn-finished':
          setRunningIds((current) => {
            const next = new Set(current)
            next.delete(event.conversationId)
            return next
          })
          if (activeIdRef.current === event.conversationId) {
            dispatch({
              type: 'turn-finished',
              turnId: event.turnId,
              stopReason: event.stopReason,
              finishedAt: event.finishedAt,
              error: event.error,
            })
            if (selectedAgentIdRef.current === event.agentId) setHandoff(null)
          }
          break

        case 'permission':
          if (activeIdRef.current === event.conversationId) {
            dispatch({ type: 'permission', request: event })
          }
          break

        case 'permission-resolved':
          dispatch({ type: 'permission-cleared', requestId: event.requestId })
          break

        case 'agent-status':
          setView((current) => {
            if (!current || current.conversation.id !== event.conversationId) {
              return current
            }
            return {
              ...current,
              runtimes: upsertRuntime(current.runtimes, event.runtime),
            }
          })
          break
      }
    })

    return unsubscribe
  }, [])

  function setActive(id: string | null): void {
    activeIdRef.current = id
    setActiveId(id)
  }

  async function prepareHandoff(
    conversationId: string,
    agentId: string,
  ): Promise<void> {
    const token = ++handoffToken.current
    setHandoff({ text: '', edited: false, loading: true })
    try {
      const text = await window.braid.previewHandoff({ conversationId, agentId })
      if (handoffToken.current !== token) return
      setHandoff(text ? { text, edited: false, loading: false } : null)
    } catch {
      if (handoffToken.current === token) setHandoff(null)
    }
  }

  async function connectInBackground(
    conversationId: string,
    agentId: string,
  ): Promise<void> {
    try {
      const result = await window.braid.connectAgent({
        conversationId,
        agentId,
      })
      setAgents((current) => upsertAgent(current, result.agent))
      setView((current) => {
        if (!current || current.conversation.id !== conversationId) return current
        return {
          ...current,
          runtimes: upsertRuntime(current.runtimes, result.runtime),
          conversation: {
            ...current.conversation,
            bindings: ensureBinding(
              current.conversation.bindings,
              result.agent.id,
            ),
          },
        }
      })
      if (
        activeIdRef.current === conversationId &&
        selectedAgentIdRef.current === agentId &&
        !handoffRef.current
      ) {
        void prepareHandoff(conversationId, agentId)
      }
    } catch {
      // The agent-status event carries the failure into the runtime state.
    }
  }

  async function openConversation(id: string): Promise<void> {
    try {
      const data = await window.braid.getConversation(id)
      setActive(data.conversation.id)
      setView(data)
      dispatch({
        type: 'load',
        turns: data.conversation.turns.map(replayTurn),
        runningTurnId: data.runningTurnId,
        permissions: data.permissions ?? [],
      })
      setShowStart(false)
      setDraft('')
      sendToken.current += 1
      setSending(false)
      setComposerError(null)
      setHandoff(null)
      setCreateError(null)

      const agentId =
        data.conversation.lastAgentId ??
        data.conversation.turns[data.conversation.turns.length - 1]?.agentId ??
        data.conversation.bindings[0]?.agentId ??
        null
      setSelectedAgentId(agentId)

      setRunningIds((current) => {
        const next = new Set(current)
        if (data.runningTurnId) next.add(data.conversation.id)
        else next.delete(data.conversation.id)
        return next
      })

      if (agentId) {
        void prepareHandoff(data.conversation.id, agentId)
        void connectInBackground(data.conversation.id, agentId)
      }
    } catch (error) {
      closeActive()
      setShowStart(true)
      setCreateError(errorMessage(error))
    }
  }

  function closeActive(): void {
    handoffToken.current += 1
    sendToken.current += 1
    setActive(null)
    setView(null)
    dispatch({ type: 'reset' })
    setSelectedAgentId(null)
    setHandoff(null)
    setDraft('')
    setSending(false)
    setComposerError(null)
  }

  function startNew(): void {
    handoffToken.current += 1
    closeActive()
    setShowStart(true)
  }

  async function create(): Promise<void> {
    const workspace = cwd.trim()
    const agentCommand = command.trim()
    if (!workspace || !agentCommand) return

    setCreating(true)
    setCreateError(null)
    try {
      const result = await window.braid.createConversation({
        workspace,
        command: agentCommand,
      })
      localStorage.setItem('braid.cwd', workspace)
      localStorage.setItem('braid.command', agentCommand)
      setAgents((current) => upsertAgent(current, result.agent))
      setSummaries((current) => upsertSummary(current, result.summary))
      setActive(result.conversation.conversation.id)
      setView(result.conversation)
      dispatch({
        type: 'load',
        turns: result.conversation.conversation.turns.map(replayTurn),
        runningTurnId: result.conversation.runningTurnId,
        permissions: result.conversation.permissions ?? [],
      })
      setSelectedAgentId(result.agent.id)
      setShowStart(false)
      setDraft('')
      setComposerError(null)
      setHandoff(null)
      handoffToken.current += 1
      sendToken.current += 1
      setSending(false)
    } catch (error) {
      setCreateError(errorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  function selectAgent(agentId: string): void {
    if (state.running || sending || !activeId) return
    setSelectedAgentId(agentId)
    setComposerError(null)
    void prepareHandoff(activeId, agentId)

    const runtime = view?.runtimes.find((item) => item.agentId === agentId)
    if (
      !runtime ||
      runtime.status === 'idle' ||
      runtime.status === 'exited' ||
      runtime.status === 'unavailable'
    ) {
      void connectInBackground(activeId, agentId)
    }
  }

  async function addAgent(agentCommand: string): Promise<void> {
    if (!activeId) throw new Error('Open a conversation first.')
    const result = await window.braid.connectAgent({
      conversationId: activeId,
      command: agentCommand,
    })
    setAgents((current) => upsertAgent(current, result.agent))
    setView((current) => {
      if (!current) return current
      return {
        ...current,
        runtimes: upsertRuntime(current.runtimes, result.runtime),
        conversation: {
          ...current.conversation,
          bindings: ensureBinding(current.conversation.bindings, result.agent.id),
        },
      }
    })
    setSelectedAgentId(result.agent.id)
    setComposerError(null)
    void prepareHandoff(activeId, result.agent.id)
  }

  function selectModel(modelId: string): void {
    if (!activeId || !selectedAgentId) return
    const conversationId = activeId
    const agentId = selectedAgentId
    window.braid
      .setModel({ conversationId, agentId, modelId })
      .then((runtime) => {
        setView((current) =>
          current && current.conversation.id === conversationId
            ? {
                ...current,
                runtimes: upsertRuntime(current.runtimes, runtime),
              }
            : current,
        )
      })
      .catch((error) => {
        if (activeIdRef.current === conversationId) {
          setComposerError(errorMessage(error))
        }
      })
  }

  function selectThinking(level: string): void {
    if (!activeId || !selectedAgentId) return
    const conversationId = activeId
    const agentId = selectedAgentId
    window.braid
      .setThinkingLevel({ conversationId, agentId, level })
      .then((runtime) => {
        setView((current) =>
          current && current.conversation.id === conversationId
            ? {
                ...current,
                runtimes: upsertRuntime(current.runtimes, runtime),
              }
            : current,
        )
      })
      .catch((error) => {
        if (activeIdRef.current === conversationId) {
          setComposerError(errorMessage(error))
        }
      })
  }

  function send(): void {
    const text = draft.trim()
    if (!text || !activeId || !selectedAgentId || state.running || sending) {
      return
    }

    const conversationId = activeId
    const agentId = selectedAgentId
    const token = ++sendToken.current
    setSending(true)
    setComposerError(null)
    setDraft('')
    const handoffText =
      handoff && !handoff.loading && handoff.edited ? handoff.text : undefined

    window.braid
      .prompt({
        conversationId,
        agentId,
        text,
        handoff: handoffText,
      })
      .then(() => {
        if (sendToken.current === token) setSending(false)
      })
      .catch((error) => {
        if (sendToken.current !== token) return
        setSending(false)
        if (activeIdRef.current === conversationId) {
          setDraft(text)
          setComposerError(errorMessage(error))
        }
      })
  }

  function cancel(): void {
    if (!activeId) return
    const conversationId = activeId
    dispatch({ type: 'cancelling' })
    window.braid.cancel(conversationId).catch((error) => {
      if (activeIdRef.current === conversationId) {
        setComposerError(errorMessage(error))
      }
    })
  }

  function decide(requestId: string, optionId: string | null): void {
    dispatch({ type: 'permission-cleared', requestId })
    window.braid
      .respondPermission({ requestId, optionId })
      .catch((error) => setComposerError(errorMessage(error)))
  }

  function reconnect(): void {
    if (!activeId || !selectedAgentId) return
    setComposerError(null)
    void connectInBackground(activeId, selectedAgentId)
  }

  function regenerateHandoff(): void {
    if (!activeId || !selectedAgentId) return
    void prepareHandoff(activeId, selectedAgentId)
  }

  async function browse(): Promise<void> {
    const picked = await window.braid.pickWorkspace()
    if (picked) setCwd(picked)
  }

  const selectedAgent =
    agents.find((agent) => agent.id === selectedAgentId) ?? null
  const selectedRuntime =
    view?.runtimes.find((runtime) => runtime.agentId === selectedAgentId) ?? null

  return (
    <div className="flex h-full bg-ink text-paper">
      <Sidebar
        activeId={activeId}
        canUpdate={bootstrap?.canUpdate ?? false}
        conversations={summaries}
        onCheckUpdates={() => {
          void window.braid.checkForUpdates().catch(() => undefined)
        }}
        onInstallUpdate={() => {
          void window.braid.installUpdate().catch(() => undefined)
        }}
        onNew={startNew}
        onOpen={(id) => void openConversation(id)}
        platform={bootstrap?.platform ?? 'darwin'}
        runningIds={runningIds}
        update={update}
      />

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar
          platform={bootstrap?.platform ?? 'darwin'}
          title={view?.conversation.title ?? null}
        />

        {!ready ? (
          <div className="flex min-h-0 flex-1 items-center justify-center px-8">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
              Loading conversations…
            </p>
          </div>
        ) : showStart || !view ? (
          <StartScreen
            command={command}
            creating={creating}
            cwd={cwd}
            error={createError}
            onBrowse={() => void browse()}
            onCommandChange={setCommand}
            onCwdChange={setCwd}
            onCreate={() => void create()}
          />
        ) : (
          <SessionView
            agents={agents}
            composerError={composerError}
            conversation={view.conversation}
            draft={draft}
            handoff={handoff}
            onAddAgent={addAgent}
            onCancel={cancel}
            onDecide={decide}
            onDraftChange={setDraft}
            onHandoffChange={(text) =>
              setHandoff((current) =>
                current ? { ...current, text, edited: true } : current,
              )
            }
            onHandoffRegenerate={regenerateHandoff}
            onReconnect={reconnect}
            onSelectAgent={selectAgent}
            onSelectModel={selectModel}
            onSelectThinking={selectThinking}
            onSend={send}
            onSuggest={setDraft}
            runtimes={view.runtimes}
            selectedAgent={selectedAgent}
            selectedAgentId={selectedAgentId}
            selectedRuntime={selectedRuntime}
            sending={sending}
            state={state}
          />
        )}
      </main>
    </div>
  )
}

function upsertAgent(
  agents: AgentProfile[],
  agent: AgentProfile,
): AgentProfile[] {
  const index = agents.findIndex((item) => item.id === agent.id)
  if (index < 0) return [agent, ...agents]
  const next = [...agents]
  next[index] = agent
  return next
}

function upsertSummary(
  summaries: ConversationSummary[],
  summary: ConversationSummary,
): ConversationSummary[] {
  const index = summaries.findIndex((item) => item.id === summary.id)
  const next =
    index < 0
      ? [summary, ...summaries]
      : summaries.map((item, position) =>
          position === index ? summary : item,
        )
  return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function upsertRuntime(
  runtimes: AgentRuntime[],
  runtime: AgentRuntime,
): AgentRuntime[] {
  const index = runtimes.findIndex((item) => item.agentId === runtime.agentId)
  if (index < 0) return [...runtimes, runtime]
  return runtimes.map((item, position) =>
    position === index ? runtime : item,
  )
}

function ensureBinding(
  bindings: StoredBinding[],
  agentId: string,
): StoredBinding[] {
  if (bindings.some((binding) => binding.agentId === agentId)) return bindings
  return [
    ...bindings,
    {
      agentId,
      sessionId: null,
      lastSeenTurn: 0,
      modelId: null,
      thinkingLevel: null,
      supportsResume: false,
      supportsLoad: false,
    },
  ]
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
