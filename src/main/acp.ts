import { randomUUID } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { spawn as crossSpawn } from 'cross-spawn'
import type {
  AcpBackend,
  BackendCallbacks,
  ClientInfo,
  ConfigOutcome,
} from './acp-backend'
import { V1Backend } from './acp-v1'
import { V2Backend } from './acp-v2'
import type {
  AgentExit,
  BraidSessionUpdate,
  ConnectRequest,
  ConnectResult,
  PermissionDecision,
  PermissionPrompt,
  PromptResult,
  SessionEvent,
} from '../shared/types'

export { readModelConfig, readThinkingConfig } from './acp-v1'

type AcpHandlers = {
  onUpdate: (event: SessionEvent) => void
  onPermission: (request: PermissionPrompt) => void
  onPermissionResolved: (requestId: string) => void
  onExit: (event: AgentExit) => void
  onLog: (line: string) => void
}

type PendingPermission = PermissionPrompt & {
  resolve: (optionId: string | null) => void
}

const INITIALIZE_TIMEOUT_MS = 15_000

function isExistingDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function compareVersionNamesDesc(a: string, b: string): number {
  const parts = (value: string) =>
    value
      .replace(/^v/, '')
      .split('.')
      .map((part) => Number.parseInt(part, 10))
  const left = parts(a)
  const right = parts(b)
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (right[i] ?? 0) - (left[i] ?? 0)
    if (diff !== 0) return diff
  }
  return b.localeCompare(a)
}

function enumeratedBinDirs(root: string, suffix: string[]): string[] {
  let entries: string[]
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort(compareVersionNamesDesc)
  } catch {
    return []
  }
  return entries
    .map((name) => join(root, name, ...suffix))
    .filter(isExistingDir)
}

export function nodeManagerBinDirs(home: string): string[] {
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming')
    return [
      join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'nodejs'),
      ...enumeratedBinDirs(join(appData, 'nvm'), []),
      join(home, '.volta', 'bin'),
      join(home, '.local', 'share', 'mise', 'shims'),
    ].filter(isExistingDir)
  }
  return [
    ...enumeratedBinDirs(join(home, '.nvm', 'versions', 'node'), ['bin']),
    ...enumeratedBinDirs(join(home, '.fnm', 'node-versions'), [
      'installation',
      'bin',
    ]),
    ...enumeratedBinDirs(join(home, '.local', 'state', 'fnm_multishells'), [
      'bin',
    ]),
    join(home, '.volta', 'bin'),
    join(home, '.nodenv', 'shims'),
    join(home, '.nodenv', 'bin'),
    join(home, '.local', 'share', 'mise', 'shims'),
    join(home, '.asdf', 'shims'),
  ].filter(isExistingDir)
}

function pathAdditions(): string[] {
  const home = homedir()
  const fixed =
    process.platform === 'win32'
      ? [
          join(
            process.env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local'),
            'pnpm',
          ),
          join(process.env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'npm'),
          join(home, '.bun', 'bin'),
          join(home, '.cargo', 'bin'),
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          join(home, '.local', 'bin'),
          join(home, '.bun', 'bin'),
          join(home, '.cargo', 'bin'),
        ]
  // A GUI-launched app inherits a minimal PATH without version-manager bin
  // dirs (nvm/fnm/volta/...), so `npx`/`node` in those dirs spawn ENOENT.
  return [...new Set([...fixed, ...nodeManagerBinDirs(home)])].filter(
    isExistingDir,
  )
}

export class AcpSession {
  private child: ChildProcessWithoutNullStreams | null = null
  private backend: AcpBackend | null = null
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
    if (this.backend || this.connecting) {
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

      const callbacks: BackendCallbacks = {
        onUpdate: (sessionId, update) => {
          if (this.suppressUpdates) return
          this.handlers?.onUpdate({ sessionId, update })
        },
        onPermission: (permissionRequest, signal) =>
          this.requestPermission(permissionRequest, signal),
        onLog: (line) => this.handlers?.onLog(line),
      }

      const failures: string[] = []
      for (const version of [2, 1] as const) {
        const child = crossSpawn(command, args, {
          cwd,
          env: agentEnvironment(),
          stdio: ['pipe', 'pipe', 'pipe'],
        }) as ChildProcessWithoutNullStreams
        this.child = child
        this.wireChild(child, handlers)

        try {
          await new Promise<void>((resolve, reject) => {
            child.once('spawn', resolve)
            child.once('error', (error) => {
              reject(new Error(`Could not start "${command}": ${error.message}`))
            })
          })
        } catch (error) {
          this.teardownAttempt(child, null)
          throw error
        }

        const backend: AcpBackend =
          version === 2
            ? new V2Backend(child, callbacks)
            : new V1Backend(child, callbacks)
        this.backend = backend

        let initialized
        try {
          initialized = await withTimeout(
            backend.initialize(this.clientInfo),
            INITIALIZE_TIMEOUT_MS,
            `ACP v${version} initialize timed out.`,
          )
        } catch (error) {
          failures.push(`ACP v${version}: ${errorMessage(error)}`)
          this.teardownAttempt(child, backend)
          continue
        }

        try {
          return await this.openSession(backend, initialized, cwd, request)
        } catch (error) {
          const message = errorMessage(error)
          const logs = this.stderrTail.slice(-6).join('\n')
          this.teardownAttempt(child, backend)
          throw new Error(logs ? `${message}\n\n${logs}` : message)
        }
      }

      const logs = this.stderrTail.slice(-6).join('\n')
      const message = `Could not negotiate ACP with "${command}":\n${failures.join('\n')}`
      throw new Error(logs ? `${message}\n\n${logs}` : message)
    } finally {
      this.connecting = false
    }
  }

  private async openSession(
    backend: AcpBackend,
    initialized: Awaited<ReturnType<AcpBackend['initialize']>>,
    cwd: string,
    request: ConnectRequest,
  ): Promise<ConnectResult> {
    const capabilities = initialized.capabilities
    let sessionId: string | null = null
    let modelConfig: ConnectResult['configOptions'][number] | null = null
    let thinkingConfig: ConnectResult['thinkingConfig'] = null
    let resumed = false
    const previousSessionId = request.resumeSessionId?.trim() || null

    if (previousSessionId && capabilities.resume) {
      try {
        const response = await backend.resumeSession(previousSessionId, cwd)
        sessionId = previousSessionId
        modelConfig = response.modelConfig
        thinkingConfig = response.thinkingConfig
        resumed = true
      } catch {
        // Fall back to load or a fresh session below.
      }
    }

    if (!sessionId && previousSessionId && capabilities.load) {
      try {
        this.suppressUpdates = true
        const response = await backend.loadSession(previousSessionId, cwd)
        sessionId = previousSessionId
        modelConfig = response.modelConfig
        thinkingConfig = response.thinkingConfig
        resumed = true
      } catch {
        // Fall back to a fresh session below.
      } finally {
        this.suppressUpdates = false
      }
    }

    if (!sessionId) {
      const session = await backend.newSession(cwd)
      sessionId = session.sessionId
      modelConfig = session.modelConfig
      thinkingConfig = session.thinkingConfig
    }

    this.sessionId = sessionId
    return {
      sessionId,
      cwd,
      protocolVersion: initialized.protocolVersion,
      agent: initialized.agent,
      capabilities,
      configOptions: modelConfig ? [modelConfig] : [],
      thinkingConfig,
      resumed,
    }
  }

  async prompt(
    text: string,
    idempotencyKey: string = randomUUID(),
  ): Promise<PromptResult> {
    const backend = this.backend
    const sessionId = this.sessionId
    if (!backend || !sessionId) {
      throw new Error('No agent session is connected.')
    }
    if (this.running) {
      throw new Error('A turn is already running.')
    }

    this.running = true
    try {
      return await backend.prompt(sessionId, text, idempotencyKey)
    } finally {
      this.running = false
      this.cancelPermissions()
    }
  }

  async setConfigOption(
    configId: string,
    value: string,
  ): Promise<ConfigOutcome> {
    const backend = this.backend
    const sessionId = this.sessionId
    if (!backend || !sessionId) {
      throw new Error('No agent session is connected.')
    }
    return backend.setConfigOption(sessionId, configId, value)
  }

  async cancel(): Promise<void> {
    this.cancelPermissions()
    if (this.backend && this.sessionId) {
      await this.backend.cancel(this.sessionId)
    }
  }

  respondPermission(decision: PermissionDecision): void {
    const pending = this.permissions.get(decision.requestId)
    if (!pending) return

    this.permissions.delete(decision.requestId)
    this.handlers?.onPermissionResolved(decision.requestId)
    pending.resolve(decision.optionId)
  }

  async disconnect(): Promise<void> {
    this.dispose()
  }

  private wireChild(
    child: ChildProcessWithoutNullStreams,
    handlers: AcpHandlers,
  ): void {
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
      if (this.child !== child || this.disposed) return
      this.backend?.abortPendingTurn(
        new Error(`Agent exited (${signal ?? code ?? 'unknown'}).`),
      )
      this.backend = null
      this.child = null
      this.sessionId = null
      this.cancelPermissions()
      handlers.onExit({ code, signal })
    })
  }

  private requestPermission(
    params: {
      sessionId: string
      toolCall: PermissionPrompt['toolCall']
      options: PermissionPrompt['options']
    },
    signal?: AbortSignal,
  ): Promise<string | null> {
    if (this.disposed) return Promise.resolve(null)
    if (signal?.aborted) return Promise.resolve(null)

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
      signal?.addEventListener(
        'abort',
        () => {
          if (!this.permissions.delete(requestId)) return
          this.handlers?.onPermissionResolved(requestId)
          resolve(null)
        },
        { once: true },
      )
      this.handlers?.onPermission({
        requestId: request.requestId,
        sessionId: request.sessionId,
        toolCall: request.toolCall,
        options: request.options,
      })
    })
  }

  private cancelPermissions(): void {
    for (const [requestId, pending] of this.permissions) {
      this.permissions.delete(requestId)
      this.handlers?.onPermissionResolved(requestId)
      pending.resolve(null)
    }
  }

  private teardownAttempt(
    child: ChildProcessWithoutNullStreams,
    backend: AcpBackend | null,
  ): void {
    if (this.backend === backend) this.backend = null
    backend?.abortPendingTurn(new Error('Agent connection closed.'))
    backend?.closeConnection()
    if (this.child === child) this.child = null
    killChild(child)
  }

  private dispose(): void {
    this.disposed = true
    this.backend?.abortPendingTurn(new Error('Agent connection closed.'))
    this.backend?.closeConnection()
    this.backend = null
    this.sessionId = null
    this.cancelPermissions()

    const child = this.child
    this.child = null
    if (child) killChild(child)
  }
}

function killChild(child: ChildProcessWithoutNullStreams): void {
  try {
    child.stdin.end()
  } catch {
    // Already gone.
  }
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

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms)
    timer.unref()
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function agentEnvironment(): NodeJS.ProcessEnv {
  const key =
    Object.keys(process.env).find((name) => name.toLowerCase() === 'path') ??
    'PATH'
  const parts = [process.env[key], ...pathAdditions()].filter(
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
  if (tokens.length === 0 && !started) {
    throw new Error('Agent command is empty.')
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

// Re-exported so existing imports of the update type from this module keep
// working for callers that only need the session update shape.
export type { BraidSessionUpdate }
