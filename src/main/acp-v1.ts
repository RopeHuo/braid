import { Readable, Writable } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  client as createClientApp,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type InitializeResponse,
  type SessionConfigOption,
} from '@agentclientprotocol/sdk'
import type {
  AcpBackend,
  BackendCallbacks,
  ClientInfo,
  ConfigOutcome,
  InitializeOutcome,
  SessionOutcome,
} from './acp-backend'
import type { ModelConfigOption, PromptResult } from '../shared/types'

export class V1Backend implements AcpBackend {
  readonly version = 1 as const
  private readonly connection: ClientConnection

  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly callbacks: BackendCallbacks,
  ) {
    const stream = ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    )

    const app = createClientApp({ name: 'braid' })
      .onNotification('session/update', ({ params }) => {
        this.callbacks.onUpdate(params.sessionId, params.update)
      })
      .onRequest('session/request_permission', async ({ params }) => {
        const optionId = await this.callbacks.onPermission({
          sessionId: params.sessionId,
          toolCall: params.toolCall,
          options: params.options,
        })
        return optionId
          ? { outcome: { outcome: 'selected', optionId } }
          : { outcome: { outcome: 'cancelled' } }
      })

    this.connection = app.connect(stream)
  }

  async initialize(clientInfo: ClientInfo): Promise<InitializeOutcome> {
    const initialized: InitializeResponse = await this.connection.agent.request(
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
        clientInfo,
      },
    )

    if (initialized.protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(
        `Agent speaks ACP v${initialized.protocolVersion}; Braid speaks v${PROTOCOL_VERSION}.`,
      )
    }

    return {
      agent: describeAgent(initialized),
      protocolVersion: initialized.protocolVersion,
      capabilities: {
        resume: Boolean(
          initialized.agentCapabilities?.sessionCapabilities?.resume,
        ),
        load: Boolean(initialized.agentCapabilities?.loadSession),
      },
    }
  }

  async newSession(cwd: string): Promise<SessionOutcome> {
    const session = await this.connection.agent.request('session/new', {
      cwd,
      mcpServers: [],
    })
    return {
      sessionId: session.sessionId,
      ...readConfigs(session.configOptions),
    }
  }

  async resumeSession(sessionId: string, cwd: string): Promise<ConfigOutcome> {
    const response = await this.connection.agent.request('session/resume', {
      sessionId,
      cwd,
      mcpServers: [],
    })
    return readConfigs(response.configOptions)
  }

  async loadSession(sessionId: string, cwd: string): Promise<ConfigOutcome> {
    const response = await this.connection.agent.request('session/load', {
      sessionId,
      cwd,
      mcpServers: [],
    })
    return readConfigs(response.configOptions)
  }

  async prompt(
    sessionId: string,
    text: string,
    _idempotencyKey: string,
  ): Promise<PromptResult> {
    const response = await this.connection.agent.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text }],
    })
    return { stopReason: response.stopReason }
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<ConfigOutcome> {
    const response = await this.connection.agent.request(
      'session/set_config_option',
      {
        sessionId,
        configId,
        value,
      },
    )
    return readConfigs(response.configOptions)
  }

  async cancel(sessionId: string): Promise<void> {
    await this.connection.agent.notify('session/cancel', { sessionId })
  }

  abortPendingTurn(_error: Error): void {
    // The SDK request itself rejects when the connection closes.
  }

  closeConnection(): void {
    try {
      this.connection.close()
    } catch {
      // The child process is killed by the owner either way.
    }
  }
}

function describeAgent(initialized: InitializeResponse) {
  const info = initialized.agentInfo
  return {
    name: info?.name ?? 'agent',
    title: info?.title ?? info?.name ?? 'Agent',
    version: info?.version ?? 'unknown',
  }
}

export function readModelConfig(
  options: readonly unknown[] | null | undefined,
): ModelConfigOption | null {
  return readSelectConfig(options, 'model')
}

export function readThinkingConfig(
  options: readonly unknown[] | null | undefined,
): ModelConfigOption | null {
  return readSelectConfig(options, 'thought_level')
}

export function readConfigs(
  options: readonly SessionConfigOption[] | null | undefined,
): ConfigOutcome {
  return {
    modelConfig: readModelConfig(options),
    thinkingConfig: readThinkingConfig(options),
  }
}

function readSelectConfig(
  options: readonly unknown[] | null | undefined,
  category: string,
): ModelConfigOption | null {
  const list = (options ?? []) as Array<Record<string, unknown>>
  const option = list.find(
    (item) => item.category === category && item.type === 'select',
  )
  if (!option) return null
  if (
    typeof option.id !== 'string' ||
    typeof option.currentValue !== 'string' ||
    !Array.isArray(option.options)
  ) {
    return null
  }

  const entries: ModelConfigOption['options'] = []
  for (const rawItem of option.options) {
    const item = rawItem as Record<string, unknown>
    if ('group' in item && Array.isArray(item.options)) {
      const groupName = typeof item.name === 'string' ? item.name : ''
      for (const rawChild of item.options) {
        const child = rawChild as Record<string, unknown>
        if (typeof child.value !== 'string' || typeof child.name !== 'string') {
          continue
        }
        entries.push({
          value: child.value,
          name: child.name,
          description:
            typeof child.description === 'string' ? child.description : null,
          group: groupName,
        })
      }
    } else if (typeof item.value === 'string' && typeof item.name === 'string') {
      entries.push({
        value: item.value,
        name: item.name,
        description:
          typeof item.description === 'string' ? item.description : null,
        group: null,
      })
    }
  }

  return {
    id: option.id,
    name: typeof option.name === 'string' ? option.name : '',
    currentValue: option.currentValue,
    options: entries,
  }
}
