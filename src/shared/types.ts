import type {
  PermissionOption,
  PromptResponse,
  SessionUpdate,
  ToolCallUpdate,
} from '@agentclientprotocol/sdk'

export type ConnectRequest = {
  command: string
  cwd: string
}

export type AgentIdentity = {
  name: string
  title: string
  version: string
}

export type ConnectResult = {
  sessionId: string
  cwd: string
  protocolVersion: number
  agent: AgentIdentity
}

export type SessionEvent = {
  sessionId: string
  update: SessionUpdate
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

export type PromptResult = {
  stopReason: PromptResponse['stopReason']
}

export type AgentExit = {
  code: number | null
  signal: string | null
}

export type Bootstrap = {
  home: string
  platform: string
  version: string
}

export type BraidApi = {
  bootstrap: () => Promise<Bootstrap>
  connect: (request: ConnectRequest) => Promise<ConnectResult>
  prompt: (text: string) => Promise<PromptResult>
  cancel: () => Promise<void>
  disconnect: () => Promise<void>
  pickWorkspace: () => Promise<string | null>
  openExternal: (url: string) => Promise<void>
  respondPermission: (decision: PermissionDecision) => Promise<void>
  onUpdate: (listener: (event: SessionEvent) => void) => () => void
  onPermission: (listener: (request: PermissionPrompt) => void) => () => void
  onPermissionResolved: (listener: (requestId: string) => void) => () => void
  onExit: (listener: (event: AgentExit) => void) => () => void
}
