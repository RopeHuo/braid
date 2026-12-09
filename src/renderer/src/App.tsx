import { useEffect, useReducer, useState, type JSX } from 'react'
import type {
  AgentExit,
  Bootstrap,
  ConnectResult,
  PermissionPrompt,
} from '../../shared/types'
import { SessionView } from './components/SessionView'
import { StartScreen } from './components/StartScreen'
import { TitleBar } from './components/TitleBar'
import {
  initialSessionState,
  sessionReducer,
} from './state/session'

type Phase = 'idle' | 'connecting' | 'connected' | 'exited'

const DEFAULT_COMMAND = 'opencode acp'

export default function App(): JSX.Element {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [command, setCommand] = useState(DEFAULT_COMMAND)
  const [cwd, setCwd] = useState('')
  const [connection, setConnection] = useState<ConnectResult | null>(null)
  const [connectError, setConnectError] = useState<string | null>(null)
  const [startNotice, setStartNotice] = useState<string | null>(null)
  const [exit, setExit] = useState<AgentExit | null>(null)
  const [draft, setDraft] = useState('')
  const [state, dispatch] = useReducer(sessionReducer, initialSessionState)

  useEffect(() => {
    let active = true
    window.braid
      .bootstrap()
      .then((info) => {
        if (!active) return
        setBootstrap(info)
        setCwd(localStorage.getItem('braid.cwd') ?? info.home)
        const savedCommand = localStorage.getItem('braid.command')
        if (savedCommand) setCommand(savedCommand)
      })
      .catch(() => {
        if (!active) return
        setBootstrap({ home: '', platform: 'darwin', version: '0.0.1' })
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const unsubscribers = [
      window.braid.onUpdate((event) =>
        dispatch({ type: 'update', update: event.update }),
      ),
      window.braid.onPermission((request: PermissionPrompt) =>
        dispatch({ type: 'permission', request }),
      ),
      window.braid.onPermissionResolved((requestId) =>
        dispatch({ type: 'permission-cleared', requestId }),
      ),
      window.braid.onExit((event) => {
        setExit(event)
        setPhase('exited')
        dispatch({ type: 'agent-exited' })
      }),
    ]
    return () => {
      for (const unsubscribe of unsubscribers) unsubscribe()
    }
  }, [])

  async function connect(): Promise<void> {
    setConnectError(null)
    setStartNotice(null)
    setExit(null)
    setPhase('connecting')
    try {
      const result = await window.braid.connect({
        command: command.trim(),
        cwd: cwd.trim(),
      })
      localStorage.setItem('braid.command', command.trim())
      localStorage.setItem('braid.cwd', cwd.trim())
      setConnection(result)
      setDraft('')
      dispatch({ type: 'reset' })
      setPhase('connected')
    } catch (error) {
      setPhase('idle')
      setConnectError(errorMessage(error))
    }
  }

  async function closeSession(): Promise<void> {
    await window.braid.disconnect().catch(() => undefined)
    setConnection(null)
    setExit(null)
    setStartNotice(null)
    setDraft('')
    dispatch({ type: 'reset' })
    setPhase('idle')
  }

  function startAgain(): void {
    const detail = exit
      ? exit.code !== null
        ? `Previous agent exited with code ${exit.code}.`
        : exit.signal
          ? `Previous agent was terminated by ${exit.signal}.`
          : 'Previous agent exited.'
      : null
    setStartNotice(detail)
    setConnection(null)
    setDraft('')
    dispatch({ type: 'reset' })
    setPhase('idle')
  }

  async function browse(): Promise<void> {
    const picked = await window.braid.pickWorkspace()
    if (picked) setCwd(picked)
  }

  function send(): void {
    const text = draft.trim()
    if (!text || !connection || state.running || phase !== 'connected') return
    setDraft('')
    dispatch({ type: 'prompt', text })
    window.braid
      .prompt(text)
      .then((result) =>
        dispatch({ type: 'prompt-finished', stopReason: result.stopReason }),
      )
      .catch((error) =>
        dispatch({ type: 'prompt-failed', message: errorMessage(error) }),
      )
  }

  function cancel(): void {
    dispatch({ type: 'cancelling' })
    window.braid
      .cancel()
      .catch((error) =>
        dispatch({ type: 'prompt-failed', message: errorMessage(error) }),
      )
  }

  function decide(requestId: string, optionId: string | null): void {
    dispatch({ type: 'permission-cleared', requestId })
    window.braid
      .respondPermission({ requestId, optionId })
      .catch((error) =>
        dispatch({ type: 'prompt-failed', message: errorMessage(error) }),
      )
  }

  const showSession =
    connection !== null && (phase === 'connected' || phase === 'exited')

  return (
    <div className="flex h-full flex-col bg-ink text-paper">
      <TitleBar
        onCloseSession={() => void closeSession()}
        platform={bootstrap?.platform ?? 'darwin'}
        sessionActive={showSession}
        version={bootstrap?.version ?? '0.0.1'}
        workspace={showSession ? connection.cwd : null}
      />

      {showSession ? (
        <SessionView
          connection={connection}
          draft={draft}
          exit={exit}
          onCancel={cancel}
          onDecide={decide}
          onDraftChange={setDraft}
          onReconnect={startAgain}
          onSend={send}
          onSuggest={setDraft}
          phase={phase === 'exited' ? 'exited' : 'connected'}
          state={state}
        />
      ) : (
        <StartScreen
          command={command}
          connecting={phase === 'connecting'}
          cwd={cwd}
          error={connectError}
          exitNotice={startNotice}
          onBrowse={() => void browse()}
          onCommandChange={setCommand}
          onConnect={() => void connect()}
          onCwdChange={setCwd}
        />
      )}
    </div>
  )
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
