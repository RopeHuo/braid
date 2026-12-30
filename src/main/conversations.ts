import { randomUUID } from 'node:crypto'
import type { ToolCallContent } from '@agentclientprotocol/sdk'
import type {
  AgentProfile,
  BraidSessionUpdate,
  AgentRuntime,
  AgentStatus,
  BraidEvent,
  ConnectAgentRequest,
  ConnectAgentResult,
  ConversationRecord,
  ConversationSummary,
  ConversationView,
  CreateConversationRequest,
  CreateConversationResult,
  ModelConfigOption,
  PermissionDecision,
  PermissionEvent,
  PermissionPrompt,
  PreviewHandoffRequest,
  PromptRequest,
  PromptResult,
  SetModelRequest,
  SetThinkingLevelRequest,
  StoredBinding,
  StoredTurn,
} from '../shared/types'
import { AcpSession, readModelConfig, readThinkingConfig } from './acp'
import { readModelConfigV2, readThinkingConfigV2 } from './acp-dialect'
import { buildDelta, buildFullBrief, composePrompt, deriveTitle } from './handoff'
import { ConversationStore, summarize } from './store'

type ClientInfo = {
  name: string
  title: string
  version: string
}

type Binding = {
  agentId: string
  acp: AcpSession | null
  sessionId: string | null
  lastSeenTurn: number
  modelId: string | null
  modelConfig: ModelConfigOption | null
  thinkingLevel: string | null
  thinkingConfig: ModelConfigOption | null
  supportsResume: boolean
  supportsLoad: boolean
  protocolVersion: number | null
  status: AgentStatus
  error: string | null
  connecting: Promise<void> | null
}

type RuntimeRecord = {
  record: ConversationRecord
  bindings: Map<string, Binding>
  running: { turn: StoredTurn; agentId: string } | null
  cancelRequested: boolean
  permissions: PermissionEvent[]
  saveTimer: NodeJS.Timeout | null
  disposed: boolean
}

export class ConversationManager {
  private readonly runtimes = new Map<string, RuntimeRecord>()
  private readonly permissionOwners = new Map<string, string>()

  constructor(
    private readonly store: ConversationStore,
    private readonly clientInfo: ClientInfo,
    private readonly emit: (event: BraidEvent) => void,
  ) {}

  async init(): Promise<void> {
    await this.store.init()
  }

  listConversations(): Promise<ConversationSummary[]> {
    return this.store.listConversations()
  }

  listAgents(): Promise<AgentProfile[]> {
    return this.store.listAgents()
  }

  async getConversation(id: string): Promise<ConversationView> {
    const runtime = await this.ensureRuntime(id)
    return this.view(runtime)
  }

  async createConversation(
    request: CreateConversationRequest,
  ): Promise<CreateConversationResult> {
    const workspace = request.workspace?.trim()
    const command = request.command?.trim()
    if (!workspace) throw new Error('Workspace is required.')
    if (!command) throw new Error('Agent command is required.')

    const profile = await this.ensureProfile(command)
    const now = new Date().toISOString()
    const record: ConversationRecord = {
      schemaVersion: 1,
      id: randomUUID(),
      title: 'New conversation',
      workspace,
      createdAt: now,
      updatedAt: now,
      lastAgentId: profile.id,
      turns: [],
      bindings: [
        {
          agentId: profile.id,
          sessionId: null,
          lastSeenTurn: 0,
          modelId: null,
          thinkingLevel: null,
          supportsResume: false,
          supportsLoad: false,
        },
      ],
    }

    await this.store.saveConversation(record)
    const runtime = this.hydrate(record)
    this.runtimes.set(record.id, runtime)

    try {
      await this.openBinding(runtime, profile.id)
    } catch (error) {
      this.runtimes.delete(record.id)
      await this.disposeRuntime(runtime)
      await this.store.deleteConversation(record.id)
      throw error
    }

    const refreshed = (await this.store.getAgent(profile.id)) ?? profile
    return {
      conversation: this.view(runtime),
      agent: refreshed,
      summary: summarize(runtime.record),
    }
  }

  async deleteConversation(id: string): Promise<void> {
    const runtime = await this.ensureRuntime(id)
    await this.disposeRuntime(runtime)
    this.runtimes.delete(id)
    await this.store.deleteConversation(id)
    this.emit({ type: 'conversation-deleted', conversationId: id })
  }

  async connectAgent(request: ConnectAgentRequest): Promise<ConnectAgentResult> {
    const runtime = await this.ensureRuntime(request.conversationId)
    const profile = request.command
      ? await this.ensureProfile(request.command)
      : await this.requireProfile(request.agentId)

    this.ensureBinding(runtime, profile.id)
    await this.openBinding(runtime, profile.id)

    const refreshed = (await this.store.getAgent(profile.id)) ?? profile
    return {
      agent: refreshed,
      runtime: this.describeRuntime(runtime, profile.id),
      conversation: summarize(runtime.record),
    }
  }

  async setModel(request: SetModelRequest): Promise<AgentRuntime> {
    const runtime = await this.ensureRuntime(request.conversationId)
    const binding = runtime.bindings.get(request.agentId)
    if (!binding) {
      throw new Error('This agent has not participated in the conversation.')
    }

    if (!binding.acp) {
      try {
        await this.openBinding(runtime, request.agentId)
      } catch {
        // Offline preference change: persist only, applied on next connect.
      }
    }

    if (binding.acp && binding.modelConfig) {
      const updated = await binding.acp.setConfigOption(
        binding.modelConfig.id,
        request.modelId,
      )
      if (updated.modelConfig) binding.modelConfig = updated.modelConfig
      if (updated.thinkingConfig) binding.thinkingConfig = updated.thinkingConfig
      binding.modelId = updated.modelConfig?.currentValue ?? request.modelId
      binding.thinkingLevel =
        updated.thinkingConfig?.currentValue ?? binding.thinkingLevel
    } else {
      binding.modelId = request.modelId
    }

    this.persistBindings(runtime)
    await this.store.saveConversation(runtime.record)
    this.emit({
      type: 'agent-status',
      conversationId: runtime.record.id,
      runtime: this.describeRuntime(runtime, request.agentId),
    })
    return this.describeRuntime(runtime, request.agentId)
  }

  async setThinkingLevel(
    request: SetThinkingLevelRequest,
  ): Promise<AgentRuntime> {
    const runtime = await this.ensureRuntime(request.conversationId)
    const binding = runtime.bindings.get(request.agentId)
    if (!binding) {
      throw new Error('This agent has not participated in the conversation.')
    }

    if (!binding.acp) {
      try {
        await this.openBinding(runtime, request.agentId)
      } catch {
        // Offline preference change: persist only, applied on next connect.
      }
    }

    if (binding.acp && binding.thinkingConfig) {
      const updated = await binding.acp.setConfigOption(
        binding.thinkingConfig.id,
        request.level,
      )
      if (updated.modelConfig) binding.modelConfig = updated.modelConfig
      if (updated.thinkingConfig) binding.thinkingConfig = updated.thinkingConfig
      binding.thinkingLevel =
        updated.thinkingConfig?.currentValue ?? request.level
    } else {
      binding.thinkingLevel = request.level
    }

    this.persistBindings(runtime)
    await this.store.saveConversation(runtime.record)
    this.emit({
      type: 'agent-status',
      conversationId: runtime.record.id,
      runtime: this.describeRuntime(runtime, request.agentId),
    })
    return this.describeRuntime(runtime, request.agentId)
  }

  async previewHandoff(request: PreviewHandoffRequest): Promise<string | null> {
    const runtime = await this.ensureRuntime(request.conversationId)
    const binding = runtime.bindings.get(request.agentId)
    const lastSeen =
      binding?.lastSeenTurn ??
      runtime.record.bindings.find((item) => item.agentId === request.agentId)
        ?.lastSeenTurn ??
      0

    if (runtime.record.turns.length === 0 || lastSeen > 0) return null
    return buildFullBrief(runtime.record)
  }

  async prompt(request: PromptRequest): Promise<PromptResult> {
    const text = request.text?.trim()
    if (!text) throw new Error('Prompt is empty.')

    const runtime = await this.ensureRuntime(request.conversationId)
    if (runtime.running) throw new Error('A turn is already running in this conversation.')
    const cancelAtStart = runtime.cancelRequested
    runtime.cancelRequested = false

    const profile = await this.requireProfile(request.agentId)
    this.ensureBinding(runtime, profile.id)
    await this.openBinding(runtime, profile.id)
    if (runtime.disposed) throw new Error('Conversation was deleted.')

    const binding = runtime.bindings.get(profile.id)
    if (!binding?.acp) throw new Error('The selected agent is not connected.')

    const refreshed = (await this.store.getAgent(profile.id)) ?? profile
    const index = runtime.record.turns.length + 1

    let context: string | null = null
    const override = request.handoff?.trim() || null
    if (binding.lastSeenTurn === 0) {
      context = override ?? buildFullBrief(runtime.record)
    } else {
      context = buildDelta(runtime.record.turns, binding.lastSeenTurn)
      if (override) {
        context = context ? `${context}\n\n${override}` : override
      }
    }

    const turn: StoredTurn = {
      id: randomUUID(),
      index,
      agentId: refreshed.id,
      agentTitle: refreshed.name ?? refreshed.command,
      agentVersion: refreshed.version ?? binding.protocolVersion?.toString() ?? 'unknown',
      modelId: binding.modelId,
      prompt: text,
      handoff: context,
      events: [],
      stopReason: null,
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    }

    if (runtime.record.title === 'New conversation') {
      runtime.record.title = deriveTitle(text)
    }
    runtime.record.turns.push(turn)
    runtime.record.lastAgentId = refreshed.id
    runtime.record.updatedAt = turn.startedAt

    binding.status = 'running'
    binding.error = null
    runtime.running = { turn, agentId: refreshed.id }

    this.emit({ type: 'turn-started', conversationId: runtime.record.id, turn })
    this.emit({
      type: 'conversation-updated',
      summary: summarize(runtime.record),
    })
    this.emit({
      type: 'agent-status',
      conversationId: runtime.record.id,
      runtime: this.describeRuntime(runtime, refreshed.id),
    })

    await this.store.saveConversation(runtime.record)

    try {
      const promptPromise = binding.acp.prompt(composePrompt(context, text), turn.id)
      if (cancelAtStart || runtime.cancelRequested) {
        runtime.cancelRequested = false
        void binding.acp.cancel().catch(() => undefined)
      }
      const result = await promptPromise
      turn.stopReason = result.stopReason
    } catch (error) {
      turn.error = errorMessage(error)
    } finally {
      turn.finishedAt = new Date().toISOString()

      if (!turn.error && binding.acp) {
        binding.lastSeenTurn = turn.index
      }
      binding.status = binding.acp ? 'idle' : 'exited'

      runtime.running = null

      if (!runtime.disposed) {
        this.persistBindings(runtime)
        runtime.record.updatedAt = turn.finishedAt

        await this.store.saveConversation(runtime.record)

        this.emit({
          type: 'turn-finished',
          conversationId: runtime.record.id,
          turnId: turn.id,
          agentId: refreshed.id,
          stopReason: turn.stopReason,
          finishedAt: turn.finishedAt,
          error: turn.error,
        })
        this.emit({
          type: 'conversation-updated',
          summary: summarize(runtime.record),
        })
        this.emit({
          type: 'agent-status',
          conversationId: runtime.record.id,
          runtime: this.describeRuntime(runtime, refreshed.id),
        })
      }
    }

    return { stopReason: turn.stopReason }
  }

  async cancel(conversationId: string): Promise<void> {
    const runtime = this.runtimes.get(conversationId)
    if (!runtime) return
    if (!runtime.running) {
      // The turn is not registered yet (prompt still in flight); remember the
      // request and apply it as soon as the prompt starts.
      runtime.cancelRequested = true
      return
    }
    const binding = runtime.bindings.get(runtime.running.agentId)
    await binding?.acp?.cancel()
  }

  respondPermission(decision: PermissionDecision): void {
    const conversationId = this.permissionOwners.get(decision.requestId)
    if (!conversationId) return

    const runtime = this.runtimes.get(conversationId)
    if (!runtime) {
      this.permissionOwners.delete(decision.requestId)
      this.emit({ type: 'permission-resolved', requestId: decision.requestId })
      return
    }

    for (const binding of runtime.bindings.values()) {
      binding.acp?.respondPermission(decision)
    }
  }

  async dispose(): Promise<void> {
    const runtimes = [...this.runtimes.values()]
    this.runtimes.clear()
    for (const runtime of runtimes) {
      await this.disposeRuntime(runtime)
    }
  }

  private async ensureRuntime(id: string): Promise<RuntimeRecord> {
    const existing = this.runtimes.get(id)
    if (existing) return existing

    const record = await this.store.getConversation(id)
    if (!record) throw new Error('Conversation not found.')

    let changed = false
    const now = new Date().toISOString()
    for (const turn of record.turns) {
      if (turn.finishedAt !== null) continue
      turn.finishedAt = now
      turn.error ??= 'Braid restarted before this turn finished.'
      changed = true
    }
    if (changed) {
      record.updatedAt = now
      await this.store.saveConversation(record)
    }

    const runtime = this.hydrate(record)
    this.runtimes.set(id, runtime)
    return runtime
  }

  private hydrate(record: ConversationRecord): RuntimeRecord {
    const bindings = new Map<string, Binding>()
    for (const stored of record.bindings) {
      bindings.set(stored.agentId, {
        agentId: stored.agentId,
        acp: null,
        sessionId: stored.sessionId,
        lastSeenTurn: stored.lastSeenTurn,
        modelId: stored.modelId,
        modelConfig: null,
        thinkingLevel: stored.thinkingLevel ?? null,
        thinkingConfig: null,
        supportsResume: stored.supportsResume,
        supportsLoad: stored.supportsLoad,
        protocolVersion: null,
        status: 'idle',
        error: null,
        connecting: null,
      })
    }

    for (const turn of record.turns) {
      if (bindings.has(turn.agentId)) continue
      bindings.set(turn.agentId, {
        agentId: turn.agentId,
        acp: null,
        sessionId: null,
        lastSeenTurn: 0,
        modelId: null,
        modelConfig: null,
        thinkingLevel: null,
        thinkingConfig: null,
        supportsResume: false,
        supportsLoad: false,
        protocolVersion: null,
        status: 'idle',
        error: null,
        connecting: null,
      })
    }

    return {
      record,
      bindings,
      running: null,
      cancelRequested: false,
      permissions: [],
      saveTimer: null,
      disposed: false,
    }
  }

  private ensureBinding(runtime: RuntimeRecord, agentId: string): Binding {
    const existing = runtime.bindings.get(agentId)
    if (existing) return existing

    const binding: Binding = {
      agentId,
      acp: null,
      sessionId: null,
      lastSeenTurn: 0,
      modelId: null,
      modelConfig: null,
      thinkingLevel: null,
      thinkingConfig: null,
      supportsResume: false,
      supportsLoad: false,
      protocolVersion: null,
      status: 'idle',
      error: null,
      connecting: null,
    }
    runtime.bindings.set(agentId, binding)
    this.persistBindings(runtime)
    return binding
  }

  private async openBinding(runtime: RuntimeRecord, agentId: string): Promise<void> {
    const binding = runtime.bindings.get(agentId)
    if (!binding) throw new Error('Agent is not part of this conversation.')
    if (binding.acp) return
    if (binding.connecting) return binding.connecting

    const profile = await this.requireProfile(agentId)
    const connect = this.connectBinding(runtime, binding, profile)
    binding.connecting = connect
    try {
      await connect
    } finally {
      binding.connecting = null
    }
  }

  private async connectBinding(
    runtime: RuntimeRecord,
    binding: Binding,
    profile: AgentProfile,
  ): Promise<void> {
    binding.status = 'connecting'
    binding.error = null
    this.emit({
      type: 'agent-status',
      conversationId: runtime.record.id,
      runtime: this.describeRuntime(runtime, binding.agentId),
    })

    const acp = new AcpSession(this.clientInfo)
    try {
      const result = await acp.connect(
        {
          command: profile.command,
          cwd: runtime.record.workspace,
          resumeSessionId: binding.sessionId,
        },
        {
          onUpdate: (event) => this.handleUpdate(runtime, binding.agentId, event),
          onPermission: (request) =>
            this.handlePermission(runtime, binding.agentId, request),
          onPermissionResolved: (requestId) => {
            const conversationId = this.permissionOwners.get(requestId)
            if (conversationId) {
              const owner = this.runtimes.get(conversationId)
              if (owner) {
                owner.permissions = owner.permissions.filter(
                  (event) => event.request.requestId !== requestId,
                )
              }
            }
            this.permissionOwners.delete(requestId)
            this.emit({ type: 'permission-resolved', requestId })
          },
          onExit: (event) => {
            binding.acp = null
            binding.sessionId = null
            binding.status = 'exited'
            binding.error = exitMessage(event.code, event.signal)
            this.persistBindings(runtime)
            void this.store.saveConversation(runtime.record)
            this.emit({
              type: 'agent-status',
              conversationId: runtime.record.id,
              runtime: this.describeRuntime(runtime, binding.agentId),
            })
          },
          onLog: (line) => console.error('[agent]', line),
        },
      )

      if (runtime.disposed) {
        await acp.disconnect()
        throw new Error('Conversation was deleted.')
      }

      binding.acp = acp
      binding.sessionId = result.sessionId
      binding.supportsResume = result.capabilities.resume
      binding.supportsLoad = result.capabilities.load
      binding.protocolVersion = result.protocolVersion
      binding.modelConfig = result.configOptions[0] ?? null
      binding.thinkingConfig = result.thinkingConfig
      binding.status = 'idle'
      binding.error = null

      if (!result.resumed && binding.lastSeenTurn > 0) {
        binding.lastSeenTurn = 0
      }

      const preferred =
        binding.modelId ?? binding.modelConfig?.currentValue ?? null
      if (
        binding.modelConfig &&
        preferred &&
        preferred !== binding.modelConfig.currentValue
      ) {
        try {
          const updated = await acp.setConfigOption(binding.modelConfig.id, preferred)
          if (updated.modelConfig) binding.modelConfig = updated.modelConfig
          if (updated.thinkingConfig) {
            binding.thinkingConfig = updated.thinkingConfig
          }
          binding.modelId = updated.modelConfig?.currentValue ?? preferred
        } catch {
          binding.modelId = binding.modelConfig.currentValue
        }
      } else {
        binding.modelId = preferred
      }

      const preferredThinking =
        binding.thinkingLevel ?? binding.thinkingConfig?.currentValue ?? null
      if (
        binding.thinkingConfig &&
        preferredThinking &&
        preferredThinking !== binding.thinkingConfig.currentValue
      ) {
        try {
          const updated = await acp.setConfigOption(
            binding.thinkingConfig.id,
            preferredThinking,
          )
          if (updated.modelConfig) binding.modelConfig = updated.modelConfig
          if (updated.thinkingConfig) {
            binding.thinkingConfig = updated.thinkingConfig
          }
          binding.thinkingLevel =
            updated.thinkingConfig?.currentValue ?? preferredThinking
        } catch {
          binding.thinkingLevel = binding.thinkingConfig.currentValue
        }
      } else {
        binding.thinkingLevel = preferredThinking
      }

      const updatedProfile: AgentProfile = {
        ...profile,
        name: result.agent.title,
        version: result.agent.version,
        lastUsedAt: new Date().toISOString(),
      }
      await this.store.saveAgent(updatedProfile)
      this.persistBindings(runtime)
      await this.store.saveConversation(runtime.record)

      this.emit({
        type: 'agent-status',
        conversationId: runtime.record.id,
        runtime: this.describeRuntime(runtime, binding.agentId),
      })
    } catch (error) {
      binding.status = 'unavailable'
      binding.error = errorMessage(error)
      binding.acp = null
      if (!runtime.disposed) {
        this.emit({
          type: 'agent-status',
          conversationId: runtime.record.id,
          runtime: this.describeRuntime(runtime, binding.agentId),
        })
      }
      throw error
    }
  }

  private refreshConfigs(
    runtime: RuntimeRecord,
    agentId: string,
    update: StoredTurn['events'][number],
  ): void {
    const binding = runtime.bindings.get(agentId)
    if (!binding) return
    const options = (update as { configOptions?: unknown[] }).configOptions
    if (!options) return
    const readers =
      binding.protocolVersion === 2
        ? { model: readModelConfigV2, thinking: readThinkingConfigV2 }
        : { model: readModelConfig, thinking: readThinkingConfig }
    const model = readers.model(options)
    const thinking = readers.thinking(options)
    if (!model && !thinking) return
    if (model) {
      binding.modelConfig = model
      binding.modelId = model.currentValue
    }
    if (thinking) {
      binding.thinkingConfig = thinking
      binding.thinkingLevel = thinking.currentValue
    }
    this.emit({
      type: 'agent-status',
      conversationId: runtime.record.id,
      runtime: this.describeRuntime(runtime, agentId),
    })
  }

  private handleUpdate(
    runtime: RuntimeRecord,
    agentId: string,
    event: { update: StoredTurn['events'][number] },
  ): void {
    if (runtime.disposed) return
    const running = runtime.running
    if (!running || running.agentId !== agentId) return

    if (event.update.sessionUpdate === 'config_option_update') {
      this.refreshConfigs(runtime, agentId, event.update)
    }

    const update = pruneUpdate(event.update)
    running.turn.events.push(update)
    this.emit({
      type: 'turn-update',
      conversationId: runtime.record.id,
      turnId: running.turn.id,
      agentId,
      update,
    })
    this.scheduleSave(runtime)
  }

  private handlePermission(
    runtime: RuntimeRecord,
    agentId: string,
    request: PermissionPrompt,
  ): void {
    if (runtime.disposed) return
    const event: PermissionEvent = {
      conversationId: runtime.record.id,
      agentId,
      request,
    }
    this.permissionOwners.set(request.requestId, runtime.record.id)
    runtime.permissions = [...runtime.permissions, event]
    this.emit({ type: 'permission', ...event })
  }

  private scheduleSave(runtime: RuntimeRecord): void {
    if (runtime.saveTimer) return
    runtime.saveTimer = setTimeout(() => {
      runtime.saveTimer = null
      void this.store.saveConversation(runtime.record).catch((error: unknown) => {
        console.error('[store] save failed', error)
      })
    }, 300)
  }

  private persistBindings(runtime: RuntimeRecord): void {
    const bindings: StoredBinding[] = []
    for (const binding of runtime.bindings.values()) {
      bindings.push({
        agentId: binding.agentId,
        sessionId: binding.sessionId,
        lastSeenTurn: binding.lastSeenTurn,
        modelId: binding.modelId,
        thinkingLevel: binding.thinkingLevel,
        supportsResume: binding.supportsResume,
        supportsLoad: binding.supportsLoad,
      })
    }
    runtime.record.bindings = bindings
  }

  private describeRuntime(runtime: RuntimeRecord, agentId: string): AgentRuntime {
    const binding = runtime.bindings.get(agentId)
    if (!binding) {
      return {
        agentId,
        status: 'unavailable',
        models: [],
        modelId: null,
        modelConfigId: null,
        thinkingOptions: [],
        thinkingLevel: null,
        thinkingConfigId: null,
        protocolVersion: null,
        error: 'Agent is not part of this conversation.',
      }
    }

    return {
      agentId,
      status: binding.status,
      models: binding.modelConfig?.options ?? [],
      modelId: binding.modelId ?? binding.modelConfig?.currentValue ?? null,
      modelConfigId: binding.modelConfig?.id ?? null,
      thinkingOptions: binding.thinkingConfig?.options ?? [],
      thinkingLevel:
        binding.thinkingLevel ?? binding.thinkingConfig?.currentValue ?? null,
      thinkingConfigId: binding.thinkingConfig?.id ?? null,
      protocolVersion: binding.protocolVersion,
      error: binding.error,
    }
  }

  private view(runtime: RuntimeRecord): ConversationView {
    return {
      conversation: runtime.record,
      runtimes: [...runtime.bindings.keys()].map((agentId) =>
        this.describeRuntime(runtime, agentId),
      ),
      runningTurnId: runtime.running?.turn.id ?? null,
      permissions: runtime.permissions,
    }
  }

  private async ensureProfile(command: string): Promise<AgentProfile> {
    const normalized = command.trim()
    if (!normalized) throw new Error('Agent command is required.')

    const agents = await this.store.listAgents()
    const existing = agents.find((agent) => agent.command === normalized)
    const now = new Date().toISOString()
    if (existing) {
      const updated = { ...existing, lastUsedAt: now }
      await this.store.saveAgent(updated)
      return updated
    }

    const profile: AgentProfile = {
      id: randomUUID(),
      command: normalized,
      name: null,
      version: null,
      createdAt: now,
      lastUsedAt: now,
    }
    await this.store.saveAgent(profile)
    return profile
  }

  private async requireProfile(agentId: string | undefined): Promise<AgentProfile> {
    if (!agentId) throw new Error('Agent is required.')
    const profile = await this.store.getAgent(agentId)
    if (!profile) throw new Error('Agent is not configured.')
    return profile
  }

  private async disposeRuntime(runtime: RuntimeRecord): Promise<void> {
    runtime.disposed = true
    runtime.permissions = []
    if (runtime.saveTimer) {
      clearTimeout(runtime.saveTimer)
      runtime.saveTimer = null
    }
    for (const binding of runtime.bindings.values()) {
      await binding.acp?.disconnect().catch(() => undefined)
      binding.acp = null
      binding.status = 'idle'
    }
    runtime.running = null
  }
}

const TOOL_TEXT_LIMIT = 24_000

function pruneUpdate(update: BraidSessionUpdate): BraidSessionUpdate {
  if (
    update.sessionUpdate !== 'tool_call' &&
    update.sessionUpdate !== 'tool_call_update'
  ) {
    return update
  }
  if (!update.content?.length) return update
  return {
    ...update,
    content: update.content.map(pruneToolContent),
  }
}

function pruneToolContent(item: ToolCallContent): ToolCallContent {
  if (item.type === 'content' && item.content.type === 'text') {
    return {
      ...item,
      content: { ...item.content, text: capText(item.content.text) },
    }
  }
  if (item.type === 'diff') {
    return { ...item, newText: capText(item.newText) }
  }
  return item
}

function capText(value: string): string {
  if (value.length <= TOOL_TEXT_LIMIT) return value
  return `${value.slice(0, TOOL_TEXT_LIMIT)}\n\n[truncated by Braid]`
}

function exitMessage(code: number | null, signal: string | null): string {
  if (code !== null) return `Agent exited with code ${code}.`
  if (signal) return `Agent was terminated by ${signal}.`
  return 'Agent exited.'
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
