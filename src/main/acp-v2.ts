import { Readable, Writable } from 'node:stream'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import {
  client as createClientApp,
  methods,
  ndJsonStream,
  PROTOCOL_VERSION,
  type ClientConnection,
  type RequestPermissionRequest,
  type SessionConfigOption as V2SessionConfigOption,
  type SessionUpdate as V2SessionUpdate,
} from '@agentclientprotocol/sdk/experimental/v2'
import type { PermissionOption, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type {
  AcpBackend,
  BackendCallbacks,
  ClientInfo,
  InitializeOutcome,
  SessionOutcome,
} from './acp-backend'
import {
  V2UpdateTranslator,
  isKnownStopReason,
  mapStopReason,
  readModelConfigV2,
} from './acp-dialect'
import type { ModelConfigOption, PromptResult, StopReason } from '../shared/types'

type TurnWaiter = {
  sessionId: string
  accepted: boolean
  sawActive: boolean
  cancelRequested: boolean
  bufferedReason: StopReason | null
  promise: Promise<StopReason>
  finish: (reason: StopReason) => void
  fail: (error: Error) => void
}

const ACTIVE_STATES = new Set(['running', 'requires_action'])

export class V2Backend implements AcpBackend {
  readonly version = 2 as const
  private readonly connection: ClientConnection
  private readonly translator = new V2UpdateTranslator()
  private pendingTurn: TurnWaiter | null = null

  constructor(
    child: ChildProcessWithoutNullStreams,
    private readonly callbacks: BackendCallbacks,
  ) {
    const stream = ndJsonStream(
      Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    )

    const app = createClientApp({ name: 'braid' })
      .onNotification(methods.client.session.update, ({ params }) => {
        this.handleUpdate(params.sessionId, params.update)
      })
      .onRequest(
        methods.client.session.requestPermission,
        async ({ params, signal }) => {
          this.applyPermissionSubject(params)
          const optionId = await this.callbacks.onPermission(
            {
              sessionId: params.sessionId,
              toolCall: permissionToolCall(params),
              options: params.options as unknown as PermissionOption[],
            },
            signal,
          )
          return optionId
            ? { outcome: { outcome: 'selected', optionId } }
            : { outcome: { outcome: 'cancelled' } }
        },
      )

    this.connection = app.connect(stream)
  }

  async initialize(clientInfo: ClientInfo): Promise<InitializeOutcome> {
    const initialized = await this.connection.agent.request(
      methods.agent.initialize,
      {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        info: clientInfo,
      },
    )

    if (initialized.protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(
        `Agent selected ACP v${initialized.protocolVersion}; Braid requested v${PROTOCOL_VERSION}.`,
      )
    }

    return {
      agent: {
        name: initialized.info.name,
        title: initialized.info.title ?? initialized.info.name,
        version: initialized.info.version,
      },
      protocolVersion: initialized.protocolVersion,
      capabilities: {
        resume: initialized.capabilities?.session != null,
        load: false,
      },
    }
  }

  async newSession(cwd: string): Promise<SessionOutcome> {
    const session = await this.connection.agent.request(
      methods.agent.session.new,
      { cwd, mcpServers: [] },
    )
    return {
      sessionId: session.sessionId,
      modelConfig: readModelConfigV2(session.configOptions),
    }
  }

  async resumeSession(
    sessionId: string,
    cwd: string,
  ): Promise<{ modelConfig: ModelConfigOption | null }> {
    const response = await this.connection.agent.request(
      methods.agent.session.resume,
      { sessionId, cwd, mcpServers: [] },
    )
    return { modelConfig: readModelConfigV2(response.configOptions) }
  }

  async loadSession(
    _sessionId: string,
    _cwd: string,
  ): Promise<{ modelConfig: ModelConfigOption | null }> {
    throw new Error('ACP v2 has no session/load; session/resume is used instead.')
  }

  async prompt(
    sessionId: string,
    text: string,
    idempotencyKey: string,
  ): Promise<PromptResult> {
    const waiter = this.createWaiter(sessionId)
    this.pendingTurn = waiter
    try {
      await this.connection.agent.request(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: 'text', text }],
        idempotencyKey,
      })
      waiter.accepted = true
      if (waiter.bufferedReason) {
        return { stopReason: waiter.bufferedReason }
      }
      const stopReason = await waiter.promise
      return { stopReason }
    } finally {
      if (this.pendingTurn === waiter) this.pendingTurn = null
    }
  }

  async setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<ModelConfigOption | null> {
    // session/set_config_option is outside the stable v2 request map, so the
    // typed overloads reject the literal; call it through the raw overload.
    const request = this.connection.agent.request.bind(
      this.connection.agent,
    ) as (
      method: string,
      params: unknown,
    ) => Promise<{ configOptions?: V2SessionConfigOption[] }>
    const response = await request('session/set_config_option', {
      sessionId,
      configId,
      value,
    })
    return readModelConfigV2(response.configOptions)
  }

  async cancel(sessionId: string): Promise<void> {
    if (this.pendingTurn?.sessionId === sessionId) {
      this.pendingTurn.cancelRequested = true
    }
    await this.connection.agent.notify(methods.agent.session.cancel, {
      sessionId,
    })
  }

  abortPendingTurn(error: Error): void {
    this.pendingTurn?.fail(error)
  }

  closeConnection(): void {
    try {
      this.connection.close()
    } catch {
      // The child process is killed by the owner either way.
    }
  }

  private createWaiter(sessionId: string): TurnWaiter {
    let finish!: (reason: StopReason) => void
    let fail!: (error: Error) => void
    const promise = new Promise<StopReason>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
    // A waiter abandoned by a rejected prompt must not surface as an
    // unhandled rejection later.
    promise.catch(() => undefined)
    return {
      sessionId,
      accepted: false,
      sawActive: false,
      cancelRequested: false,
      bufferedReason: null,
      promise,
      finish,
      fail,
    }
  }

  private applyPermissionSubject(params: RequestPermissionRequest): void {
    const subject = params.subject
    if (!subject || subject.type !== 'tool_call') return
    const translated = this.translator.translate({
      sessionUpdate: 'tool_call_update',
      ...(subject.toolCall as Record<string, unknown>),
    } as V2SessionUpdate)
    if (translated.kind !== 'events') return
    for (const event of translated.events) {
      this.callbacks.onUpdate(params.sessionId, event)
    }
  }

  private handleUpdate(sessionId: string, update: V2SessionUpdate): void {
    const translated = this.translator.translate(update)
    if (translated.kind === 'state') {
      this.handleState(sessionId, translated.state, translated.stopReason)
      return
    }
    if (translated.kind === 'drop') return
    for (const event of translated.events) {
      this.callbacks.onUpdate(sessionId, event)
    }
  }

  private handleState(
    sessionId: string,
    state: string,
    stopReason: unknown,
  ): void {
    const waiter = this.pendingTurn
    if (!waiter || waiter.sessionId !== sessionId) return

    if (state === 'unknown') {
      waiter.fail(
        new Error('The agent stopped reporting this session (state unknown).'),
      )
      return
    }

    if (state === 'idle') {
      if (!isKnownStopReason(stopReason)) {
        this.callbacks.onLog(
          `ACP v2 idle state reported unknown stop reason ${JSON.stringify(stopReason)}; treating the turn as error.`,
        )
      }
      const reason = mapStopReason(stopReason)
      const mayComplete =
        waiter.sawActive ||
        waiter.cancelRequested ||
        (waiter.accepted &&
          stopReason !== undefined &&
          stopReason !== null)
      if (!mayComplete) return
      if (waiter.accepted) {
        waiter.finish(reason)
      } else {
        waiter.bufferedReason = reason
      }
      return
    }

    if (ACTIVE_STATES.has(state) || state.startsWith('_')) {
      waiter.sawActive = true
    }
  }
}

function permissionToolCall(params: RequestPermissionRequest): ToolCallUpdate {
  const subject = params.subject
  if (subject?.type === 'tool_call') {
    return subject.toolCall as unknown as ToolCallUpdate
  }

  const command = subject?.type === 'command' ? subject.command : params.description
  return {
    toolCallId:
      subject?.type === 'command' ? (subject.toolCallId ?? '') : '',
    title: params.title,
    kind: 'execute',
    content: command
      ? [{ type: 'content', content: { type: 'text', text: command } }]
      : [],
  } as unknown as ToolCallUpdate
}
