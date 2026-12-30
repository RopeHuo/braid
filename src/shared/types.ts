import type {
  PermissionOption,
  PromptResponse,
  SessionUpdate,
  ToolCallUpdate,
} from '@agentclientprotocol/sdk'

export type ConnectRequest = {
  command: string
  cwd: string
  resumeSessionId?: string | null
}

export type AgentIdentity = {
  name: string
  title: string
  version: string
}

export type AgentCapabilities = {
  resume: boolean
  load: boolean
}

export type ConnectResult = {
  sessionId: string
  cwd: string
  protocolVersion: number
  agent: AgentIdentity
  capabilities: AgentCapabilities
  configOptions: ModelConfigOption[]
  thinkingConfig: ModelConfigOption | null
  resumed: boolean
}

export type UpsertContentBlock =
  | { type: 'text'; text: string }
  | { type: Exclude<string, 'text'>; [key: string]: unknown }

export type MessageUpsertUpdate =
  | {
      sessionUpdate: 'user_message' | 'agent_message' | 'agent_thought'
      messageId: string
      content: UpsertContentBlock[]
    }

export type MessageRemovedUpdate = {
  sessionUpdate: '_message_removed'
  messageId: string
  removed: number
}

export type PlanMarkdownUpdate = {
  sessionUpdate: 'plan_markdown'
  planId: string
  content: string
}

export type BraidSessionUpdate =
  | SessionUpdate
  | MessageUpsertUpdate
  | MessageRemovedUpdate
  | PlanMarkdownUpdate

export type SessionEvent = {
  sessionId: string
  update: BraidSessionUpdate
}

export type PermissionPrompt = {
  requestId: string
  sessionId: string
  toolCall: ToolCallUpdate
  options: PermissionOption[]
}

export type PermissionDecision = {
  requestId: string
  optionId: string | null
}

export type StopReason = PromptResponse['stopReason'] | 'error'

export type PromptResult = {
  stopReason: StopReason | null
}

export type AgentExit = {
  code: number | null
  signal: string | null
}

export type Bootstrap = {
  home: string
  platform: string
  version: string
  canUpdate: boolean
}

export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | {
      state: 'downloading'
      version: string
      percent: number
      phase: 'download' | 'apply'
    }
  | { state: 'downloaded'; version: string }
  | { state: 'not-available' }
  | { state: 'error'; message: string }

// --- Conversation model ---------------------------------------------------

export type AgentStatus = 'idle' | 'connecting' | 'running' | 'exited' | 'unavailable'

export type AgentProfile = {
  id: string
  command: string
  name: string | null
  version: string | null
  createdAt: string
  lastUsedAt: string
}

export type ConversationAgentRef = {
  id: string
  title: string
}

export type ConversationSummary = {
  id: string
  title: string
  workspace: string
  createdAt: string
  updatedAt: string
  turnCount: number
  lastAgentId: string | null
  agents: ConversationAgentRef[]
}

export type StoredTurn = {
  id: string
  index: number
  agentId: string
  agentTitle: string
  agentVersion: string
  modelId: string | null
  prompt: string
  handoff: string | null
  events: BraidSessionUpdate[]
  stopReason: StopReason | null
  error: string | null
  startedAt: string
  finishedAt: string | null
}

export type StoredBinding = {
  agentId: string
  sessionId: string | null
  lastSeenTurn: number
  modelId: string | null
  thinkingLevel: string | null
  supportsResume: boolean
  supportsLoad: boolean
}

export type ConversationRecord = {
  schemaVersion: 1
  id: string
  title: string
  workspace: string
  createdAt: string
  updatedAt: string
  lastAgentId: string | null
  turns: StoredTurn[]
  bindings: StoredBinding[]
}

export type ModelOption = {
  value: string
  name: string
  description: string | null
  group: string | null
}

export type ModelConfigOption = {
  id: string
  name: string
  currentValue: string
  options: ModelOption[]
}

export type AgentRuntime = {
  agentId: string
  status: AgentStatus
  models: ModelOption[]
  modelId: string | null
  modelConfigId: string | null
  thinkingOptions: ModelOption[]
  thinkingLevel: string | null
  thinkingConfigId: string | null
  protocolVersion: number | null
  error: string | null
}

export type ConversationView = {
  conversation: ConversationRecord
  runtimes: AgentRuntime[]
  runningTurnId: string | null
  permissions: PermissionEvent[]
}

export type PermissionEvent = {
  conversationId: string
  agentId: string
  request: PermissionPrompt
}

export type TurnFinished = {
  conversationId: string
  turnId: string
  agentId: string
  stopReason: StopReason | null
  finishedAt: string
  error: string | null
}

export type BraidEvent =
  | { type: 'new-conversation' }
  | { type: 'open-conversation'; conversationId: string }
  | { type: 'conversation-updated'; summary: ConversationSummary }
  | { type: 'conversation-deleted'; conversationId: string }
  | { type: 'turn-started'; conversationId: string; turn: StoredTurn }
  | {
      type: 'turn-update'
      conversationId: string
      turnId: string
      agentId: string
      update: BraidSessionUpdate
    }
  | ({ type: 'turn-finished' } & TurnFinished)
  | ({ type: 'permission' } & PermissionEvent)
  | { type: 'permission-resolved'; requestId: string }
  | { type: 'agent-status'; conversationId: string; runtime: AgentRuntime }

export type CreateConversationRequest = {
  workspace: string
  command: string
}

export type CreateConversationResult = {
  conversation: ConversationView
  agent: AgentProfile
  summary: ConversationSummary
}

export type ConnectAgentRequest = {
  conversationId: string
  agentId?: string
  command?: string
}

export type ConnectAgentResult = {
  agent: AgentProfile
  runtime: AgentRuntime
  conversation: ConversationSummary
}

export type PromptRequest = {
  conversationId: string
  agentId: string
  text: string
  handoff?: string | null
}

export type SetModelRequest = {
  conversationId: string
  agentId: string
  modelId: string
}

export type SetThinkingLevelRequest = {
  conversationId: string
  agentId: string
  level: string
}

export type PreviewHandoffRequest = {
  conversationId: string
  agentId: string
}

export type BraidApi = {
  bootstrap: () => Promise<Bootstrap>
  pickWorkspace: () => Promise<string | null>
  openExternal: (url: string) => Promise<void>

  listAgents: () => Promise<AgentProfile[]>
  listConversations: () => Promise<ConversationSummary[]>
  getConversation: (conversationId: string) => Promise<ConversationView>
  createConversation: (
    request: CreateConversationRequest,
  ) => Promise<CreateConversationResult>
  showConversationMenu: (conversationId: string) => Promise<void>

  connectAgent: (request: ConnectAgentRequest) => Promise<ConnectAgentResult>
  previewHandoff: (request: PreviewHandoffRequest) => Promise<string | null>
  setModel: (request: SetModelRequest) => Promise<AgentRuntime>
  setThinkingLevel: (request: SetThinkingLevelRequest) => Promise<AgentRuntime>

  prompt: (request: PromptRequest) => Promise<PromptResult>
  cancel: (conversationId: string) => Promise<void>
  respondPermission: (decision: PermissionDecision) => Promise<void>

  getUpdateStatus: () => Promise<UpdateStatus>
  checkForUpdates: () => Promise<void>
  installUpdate: () => Promise<void>
  onUpdate: (listener: (status: UpdateStatus) => void) => () => void

  onEvent: (listener: (event: BraidEvent) => void) => () => void
}
