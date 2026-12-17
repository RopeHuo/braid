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
      modelConfig: readModelConfig(session.configOptions),
    }
  }

  async resumeSession(
    sessionId: string,
    cwd: string,
  ): Promise<{ modelConfig: ModelConfigOption | null }> {
    const response = await this.connection.agent.request('session/resume', {
      sessionId,
      cwd,
      mcpServers: [],
    })
    return { modelConfig: readModelConfig(response.configOptions) }
  }

  async loadSession(
    sessionId: string,
    cwd: string,
  ): Promise<{ modelConfig: ModelConfigOption | null }> {
    const response = await this.connection.agent.request('session/load', {
      sessionId,
      cwd,
      mcpServers: [],
    })
    return { modelConfig: readModelConfig(response.configOptions) }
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
  ): Promise<ModelConfigOption | null> {
    const response = await this.connection.agent.request(
      'session/set_config_option',
      {
        sessionId,
        configId,
        value,
      },
    )
    return readModelConfig(response.configOptions)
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
