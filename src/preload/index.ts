import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  AgentExit,
  Bootstrap,
  BraidApi,
  ConnectRequest,
  ConnectResult,
  PermissionDecision,
  PermissionPrompt,
  PromptResult,
  SessionEvent,
} from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: BraidApi = {
  bootstrap: () => ipcRenderer.invoke('braid:bootstrap') as Promise<Bootstrap>,
  connect: (request: ConnectRequest) =>
    ipcRenderer.invoke('braid:connect', request) as Promise<ConnectResult>,
  prompt: (text: string) =>
    ipcRenderer.invoke('braid:prompt', text) as Promise<PromptResult>,
  cancel: () => ipcRenderer.invoke('braid:cancel') as Promise<void>,
  disconnect: () => ipcRenderer.invoke('braid:disconnect') as Promise<void>,
  pickWorkspace: () => ipcRenderer.invoke('braid:pick-workspace') as Promise<string | null>,
  openExternal: (url: string) =>
    ipcRenderer.invoke('braid:open-external', url) as Promise<void>,
  respondPermission: (decision: PermissionDecision) =>
    ipcRenderer.invoke('braid:permission-response', decision) as Promise<void>,
  onUpdate: (listener: (event: SessionEvent) => void) =>
    subscribe('braid:update', listener),
  onPermission: (listener: (request: PermissionPrompt) => void) =>
    subscribe('braid:permission', listener),
  onPermissionResolved: (listener: (requestId: string) => void) =>
    subscribe('braid:permission-resolved', listener),
  onExit: (listener: (event: AgentExit) => void) => subscribe('braid:exit', listener),
}

contextBridge.exposeInMainWorld('braid', api)
