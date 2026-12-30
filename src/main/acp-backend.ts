import type { PermissionOption, ToolCallUpdate } from '@agentclientprotocol/sdk'
import type {
  AgentIdentity,
  BraidSessionUpdate,
  ModelConfigOption,
  PromptResult,
} from '../shared/types'

export type ClientInfo = {
  name: string
  title: string
  version: string
}

/** What a backend needs from the session that owns the child process. */
export type BackendCallbacks = {
  onUpdate: (sessionId: string, update: BraidSessionUpdate) => void
  onPermission: (
    request: {
      sessionId: string
      toolCall: ToolCallUpdate
      options: PermissionOption[]
    },
    signal?: AbortSignal,
  ) => Promise<string | null>
  onLog: (line: string) => void
}

export type InitializeOutcome = {
  agent: AgentIdentity
  protocolVersion: number
  capabilities: { resume: boolean; load: boolean }
}

export type SessionOutcome = {
  sessionId: string
  modelConfig: ModelConfigOption | null
  thinkingConfig: ModelConfigOption | null
}

export type ConfigOutcome = {
  modelConfig: ModelConfigOption | null
  thinkingConfig: ModelConfigOption | null
}

export interface AcpBackend {
  readonly version: 1 | 2
  initialize(clientInfo: ClientInfo): Promise<InitializeOutcome>
  newSession(cwd: string): Promise<SessionOutcome>
  resumeSession(sessionId: string, cwd: string): Promise<ConfigOutcome>
  loadSession(sessionId: string, cwd: string): Promise<ConfigOutcome>
  prompt(
    sessionId: string,
    text: string,
    idempotencyKey: string,
  ): Promise<PromptResult>
  setConfigOption(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<ConfigOutcome>
  cancel(sessionId: string): Promise<void>
  abortPendingTurn(error: Error): void
  closeConnection(): void
}
