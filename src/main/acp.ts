import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { spawn as crossSpawn } from 'cross-spawn'
import {
  client as createClientApp,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type InitializeResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
} from '@agentclientprotocol/sdk'
import type {
  AgentExit,
  ConnectRequest,
  ConnectResult,
  ModelConfigOption,
  PermissionDecision,
  PermissionPrompt,
  PromptResult,
  SessionEvent,
} from '../shared/types'

type AcpHandlers = {
  onUpdate: (event: SessionEvent) => void
  onPermission: (request: PermissionPrompt) => void
  onPermissionResolved: (requestId: string) => void
  onExit: (event: AgentExit) => void
  onLog: (line: string) => void
}

type PendingPermission = PermissionPrompt & {
  resolve: (response: RequestPermissionResponse) => void
}

type ClientInfo = {
  name: string
  title: string
  version: string
}

const PATH_ADDITIONS = process.platform === 'win32'
  ? [
      join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData', 'Local'), 'pnpm'),
      join(process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming'), 'npm'),
      join(homedir(), '.bun', 'bin'),
      join(homedir(), '.cargo', 'bin'),
    ]
  : [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      join(homedir(), '.local', 'bin'),
      join(homedir(), '.bun', 'bin'),
      join(homedir(), '.cargo', 'bin'),
    ]

export class AcpSession {
  private child: ChildProcessWithoutNullStreams | null = null
  private connection: ClientConnection | null = null
  private sessionId: string | null = null
  private handlers: AcpHandlers | null = null
  private permissions = new Map<string, PendingPermission>()
  private stderrTail: string[] = []
  private running = false
  private connecting = false
  private disposed = false
  private suppressUpdates = false

  constructor(private readonly clientInfo: ClientInfo) {}

  async connect(request: ConnectRequest, handlers: AcpHandlers): Promise<ConnectResult> {
    if (this.connection || this.connecting) {
      throw new Error('An agent is already connected.')
    }
    this.connecting = true
    this.stderrTail = []

    try {
      const cwd = request.cwd.trim()
      if (!isAbsolute(cwd)) {
        throw new Error('Workspace must be an absolute path.')
      }
      try {
        if (!statSync(cwd).isDirectory()) {
          throw new Error('Workspace is not a directory.')
        }
      } catch {
        throw new Error(`Workspace does not exist: ${cwd}`)
      }

      const { command, args } = parseCommandInput(request.command)
      this.handlers = handlers
      this.disposed = false

      const child = crossSpawn(command, args, {
        cwd,
        env: agentEnvironment(),
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as ChildProcessWithoutNullStreams
      this.child = child

      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve)
        child.once('error', (error) => {
          reject(new Error(`Could not start "${command}": ${error.message}`))
        })
      })

      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        for (const line of chunk.split('\n')) {
          if (!line.trim()) continue
          this.stderrTail.push(line)
          if (this.stderrTail.length > 40) this.stderrTail.shift()
          handlers.onLog(line)
        }
      })

      child.once('exit', (code, signal) => {
        if (this.disposed) return
        this.connection = null
        this.sessionId = null
        this.cancelPermissions()
        handlers.onExit({ code, signal })
      })

      try {
        const stream = ndJsonStream(
          Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
          Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
        )

        const app = createClientApp({ name: 'braid' })
          .onNotification('session/update', ({ params }) => {
            if (this.suppressUpdates) return
            this.handlers?.onUpdate({
              sessionId: params.sessionId,
              update: params.update,
            })
          })
          .onRequest('session/request_permission', ({ params }) => {
            return this.requestPermission(params)
          })

        const connection = app.connect(stream)
        this.connection = connection

        const initialized: InitializeResponse = await connection.agent.request(
          'initialize',
          {
            protocolVersion: PROTOCOL_VERSION,
            clientCapabilities: {
              fs: {
                readTextFile: false,
                writeTextFile: false,
              },
              terminal: false,
            },
            clientInfo: this.clientInfo,
          },
        )

        if (initialized.protocolVersion !== PROTOCOL_VERSION) {
          throw new Error(
            `Agent speaks ACP v${initialized.protocolVersion}; Braid speaks v${PROTOCOL_VERSION}.`,
          )
        }

        const capabilities = {
          resume: Boolean(
            initialized.agentCapabilities?.sessionCapabilities?.resume,
          ),
          load: Boolean(initialized.agentCapabilities?.loadSession),
        }

        let sessionId: string | null = null
        let configOptions: SessionConfigOption[] = []
        let resumed = false
        const previousSessionId = request.resumeSessionId?.trim() || null

        if (previousSessionId && capabilities.resume) {
          try {
            const response = await connection.agent.request('session/resume', {
              sessionId: previousSessionId,
              cwd,
              mcpServers: [],
            })
            sessionId = previousSessionId
            configOptions = response.configOptions ?? []
            resumed = true
          } catch {
            // Fall back to load or a fresh session below.
          }
        }

        if (!sessionId && previousSessionId && capabilities.load) {
          try {
            this.suppressUpdates = true
            const response = await connection.agent.request('session/load', {
              sessionId: previousSessionId,
              cwd,
              mcpServers: [],
            })
            sessionId = previousSessionId
            configOptions = response.configOptions ?? []
            resumed = true
          } catch {
            // Fall back to a fresh session below.
          } finally {
            this.suppressUpdates = false
          }
        }

        if (!sessionId) {
          const session = await connection.agent.request('session/new', {
            cwd,
            mcpServers: [],
          })
          sessionId = session.sessionId
          configOptions = session.configOptions ?? []
        }

        this.sessionId = sessionId
        const modelConfig = readModelConfig(configOptions)

        return {
          sessionId,
          cwd,
          protocolVersion: initialized.protocolVersion,
          agent: describeAgent(initialized),
          capabilities,
          configOptions: modelConfig ? [modelConfig] : [],
          resumed,
        }
      } catch (error) {
        const message = errorMessage(error)
        const logs = this.stderrTail.slice(-6).join('\n')
        this.dispose()
        throw new Error(logs ? `${message}\n\n${logs}` : message)
      }
    } finally {
      this.connecting = false
    }
  }

  async prompt(text: string): Promise<PromptResult> {
    const connection = this.connection
    const sessionId = this.sessionId
    if (!connection || !sessionId) {
      throw new Error('No agent session is connected.')
    }
    if (this.running) {
      throw new Error('A turn is already running.')
    }

    this.running = true
    try {
      const response = await connection.agent.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      })
      return { stopReason: response.stopReason }
    } finally {
      this.running = false
      this.cancelPermissions()
    }
  }

  async setConfigOption(
    configId: string,
    value: string,
  ): Promise<ModelConfigOption | null> {
    const connection = this.connection
    const sessionId = this.sessionId
    if (!connection || !sessionId) {
      throw new Error('No agent session is connected.')
    }
    const response = await connection.agent.request('session/set_config_option', {
      sessionId,
      configId,
      value,
    })
    return readModelConfig(response.configOptions)
  }

  async cancel(): Promise<void> {
    this.cancelPermissions()
    if (this.connection && this.sessionId) {
      await this.connection.agent.notify('session/cancel', {
        sessionId: this.sessionId,
      })
    }
  }

  respondPermission(decision: PermissionDecision): void {
    const pending = this.permissions.get(decision.requestId)
    if (!pending) return

    this.permissions.delete(decision.requestId)
    this.handlers?.onPermissionResolved(decision.requestId)
    pending.resolve(
      decision.optionId
        ? { outcome: { outcome: 'selected', optionId: decision.optionId } }
        : { outcome: { outcome: 'cancelled' } },
    )
  }

  async disconnect(): Promise<void> {
    this.dispose()
  }

  private requestPermission(
    params: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    if (this.disposed) {
      return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    }

    return new Promise((resolve) => {
      const requestId = `permission-${randomUUID()}`
      const request: PendingPermission = {
        requestId,
        sessionId: params.sessionId,
        toolCall: params.toolCall,
        options: params.options,
        resolve,
      }
      this.permissions.set(requestId, request)
      this.handlers?.onPermission(stripResolver(request))
    })
  }

  private cancelPermissions(): void {
    for (const [requestId, pending] of this.permissions) {
      this.permissions.delete(requestId)
      this.handlers?.onPermissionResolved(requestId)
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }
  }

  private dispose(): void {
    this.disposed = true
    this.connection = null
    this.sessionId = null
    this.cancelPermissions()

    const child = this.child
    this.child = null
    if (!child) return

    child.stdin.end()
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      const timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL')
        }
      }, 2000)
      timer.unref()
    }
  }
}

function stripResolver(request: PendingPermission): PermissionPrompt {
  return {
    requestId: request.requestId,
    sessionId: request.sessionId,
    toolCall: request.toolCall,
    options: request.options,
  }
}

function describeAgent(initialized: InitializeResponse): ConnectResult['agent'] {
  const info = initialized.agentInfo
  return {
    name: info?.name ?? 'agent',
    title: info?.title ?? info?.name ?? 'Agent',
    version: info?.version ?? 'unknown',
  }
}

export function readModelConfig(
  options: SessionConfigOption[] | null | undefined,
): ModelConfigOption | null {
  const option = options?.find(
    (item) => item.category === 'model' && item.type === 'select',
  )
  if (!option || option.type !== 'select') return null

  const rawOptions = option.options
  const entries: ModelConfigOption['options'] = []

  for (const item of rawOptions) {
    if ('group' in item) {
      for (const child of item.options) {
        entries.push({
          value: child.value,
          name: child.name,
          description: child.description ?? null,
          group: item.name,
        })
      }
    } else {
      entries.push({
        value: item.value,
        name: item.name,
        description: item.description ?? null,
        group: null,
      })
    }
  }

  return {
    id: option.id,
    name: option.name,
    currentValue: option.currentValue,
    options: entries,
  }
}

function agentEnvironment(): NodeJS.ProcessEnv {
  const key =
    Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ??
    'PATH'
  const parts = [process.env[key], ...PATH_ADDITIONS].filter(
    (part): part is string => Boolean(part),
  )
  return { ...process.env, [key]: parts.join(delimiter) }
}

export function parseCommandInput(
  input: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false
  let started = false

  for (const char of input.trim()) {
    if (escaped) {
      current += char
      started = true
      escaped = false
      continue
    }
    // Backslash is a path separator on Windows, not an escape character.
    if (char === '\\' && platform !== 'win32' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) {
        quote = null
      } else {
        current += char
      }
      started = true
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      started = true
      continue
    }
    if (/\s/.test(char)) {
      if (started) {
        tokens.push(current)
        current = ''
        started = false
      }
      continue
    }
    current += char
    started = true
  }

  if (escaped || quote) {
    throw new Error('Agent command has an unterminated quote or escape.')
  }
  if (started) tokens.push(current)
  if (tokens.length === 0) {
    throw new Error('Agent command is empty.')
  }

  const [rawCommand, ...args] = tokens
  return { command: expandHome(rawCommand!, platform), args }
}

function expandHome(path: string, platform: NodeJS.Platform): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  if (platform === 'win32' && path.startsWith('~\\')) {
    return join(homedir(), path.slice(2))
  }
  return path
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return 'Unknown error'
  }
}
