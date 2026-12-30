import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  AgentProfile,
  BraidApi,
  BraidEvent,
  ConnectAgentRequest,
  ConnectAgentResult,
  ConversationSummary,
  ConversationView,
  CreateConversationRequest,
  CreateConversationResult,
  PermissionDecision,
  PreviewHandoffRequest,
  PromptRequest,
  PromptResult,
  SetModelRequest,
  SetThinkingLevelRequest,
  UpdateStatus,
} from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: BraidApi = {
  bootstrap: () => ipcRenderer.invoke('braid:bootstrap'),
  pickWorkspace: () => ipcRenderer.invoke('braid:pick-workspace'),
  openExternal: (url: string) => ipcRenderer.invoke('braid:open-external', url),

  listAgents: () =>
    ipcRenderer.invoke('braid:list-agents') as Promise<AgentProfile[]>,
  listConversations: () =>
    ipcRenderer.invoke('braid:list-conversations') as Promise<ConversationSummary[]>,
  getConversation: (conversationId: string) =>
    ipcRenderer.invoke('braid:get-conversation', conversationId) as Promise<ConversationView>,
  createConversation: (request: CreateConversationRequest) =>
    ipcRenderer.invoke(
      'braid:create-conversation',
      request,
    ) as Promise<CreateConversationResult>,
  showConversationMenu: (conversationId: string) =>
    ipcRenderer.invoke('braid:conversation-menu', conversationId) as Promise<void>,

  connectAgent: (request: ConnectAgentRequest) =>
    ipcRenderer.invoke('braid:connect-agent', request) as Promise<ConnectAgentResult>,
  previewHandoff: (request: PreviewHandoffRequest) =>
    ipcRenderer.invoke('braid:preview-handoff', request) as Promise<string | null>,
  setModel: (request: SetModelRequest) =>
    ipcRenderer.invoke('braid:set-model', request),
  setThinkingLevel: (request: SetThinkingLevelRequest) =>
    ipcRenderer.invoke('braid:set-thinking-level', request),

  prompt: (request: PromptRequest) =>
    ipcRenderer.invoke('braid:prompt', request) as Promise<PromptResult>,
  cancel: (conversationId: string) =>
    ipcRenderer.invoke('braid:cancel', conversationId) as Promise<void>,
  respondPermission: (decision: PermissionDecision) =>
    ipcRenderer.invoke('braid:permission-response', decision) as Promise<void>,

  getUpdateStatus: () =>
    ipcRenderer.invoke('braid:update-status') as Promise<UpdateStatus>,
  checkForUpdates: () =>
    ipcRenderer.invoke('braid:check-updates') as Promise<void>,
  installUpdate: () =>
    ipcRenderer.invoke('braid:install-update') as Promise<void>,
  onUpdate: (listener: (status: UpdateStatus) => void) =>
    subscribe('braid:update', listener),

  onEvent: (listener: (event: BraidEvent) => void) =>
    subscribe('braid:event', listener),
}

contextBridge.exposeInMainWorld('braid', api)
