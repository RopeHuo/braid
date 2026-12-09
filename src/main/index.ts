import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { ConversationManager } from './conversations'
import { ConversationStore } from './store'
import type {
  BraidEvent,
  ConnectAgentRequest,
  CreateConversationRequest,
  PermissionDecision,
  PreviewHandoffRequest,
  PromptRequest,
  SetModelRequest,
} from '../shared/types'

let mainWindow: BrowserWindow | null = null
let manager: ConversationManager | null = null

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#12110f' : '#f3efe6'
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 760,
    minHeight: 540,
    show: false,
    backgroundColor: windowBackground(),
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    webPreferences: {
      preload: fileURLToPath(new URL('../preload/index.cjs', import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow = window

  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  window.on('closed', () => {
    mainWindow = null
    void manager?.dispose()
  })

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  if (rendererUrl) {
    void window.loadURL(rendererUrl)
  } else {
    void window.loadFile(
      fileURLToPath(new URL('../renderer/index.html', import.meta.url)),
    )
  }
}

function send(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function registerIpc(conversations: ConversationManager): void {
  ipcMain.handle('braid:bootstrap', () => ({
    home: app.getPath('home'),
    platform: process.platform,
    version: app.getVersion(),
  }))

  ipcMain.handle('braid:pick-workspace', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a workspace',
      properties: ['openDirectory', 'createDirectory'],
    })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle('braid:open-external', async (_event, url: unknown) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
      throw new Error('Only http(s) links can be opened.')
    }
    await shell.openExternal(url)
  })

  ipcMain.handle('braid:list-agents', () => conversations.listAgents())
  ipcMain.handle('braid:list-conversations', () => conversations.listConversations())

  ipcMain.handle('braid:get-conversation', (_event, conversationId: unknown) => {
    return conversations.getConversation(requireId(conversationId))
  })

  ipcMain.handle(
    'braid:create-conversation',
    (_event, request: CreateConversationRequest) => {
      if (
        typeof request?.workspace !== 'string' ||
        typeof request?.command !== 'string'
      ) {
        throw new Error('Invalid conversation request.')
      }
      return conversations.createConversation(request)
    },
  )

  ipcMain.handle('braid:delete-conversation', (_event, conversationId: unknown) => {
    return conversations.deleteConversation(requireId(conversationId))
  })

  ipcMain.handle('braid:connect-agent', (_event, request: ConnectAgentRequest) => {
    if (typeof request?.conversationId !== 'string') {
      throw new Error('Invalid agent connection request.')
    }
    if (request.agentId !== undefined && typeof request.agentId !== 'string') {
      throw new Error('Invalid agent id.')
    }
    if (request.command !== undefined && typeof request.command !== 'string') {
      throw new Error('Invalid agent command.')
    }
    return conversations.connectAgent(request)
  })

  ipcMain.handle('braid:preview-handoff', (_event, request: PreviewHandoffRequest) => {
    if (
      typeof request?.conversationId !== 'string' ||
      typeof request?.agentId !== 'string'
    ) {
      throw new Error('Invalid handoff request.')
    }
    return conversations.previewHandoff(request)
  })

  ipcMain.handle('braid:set-model', (_event, request: SetModelRequest) => {
    if (
      typeof request?.conversationId !== 'string' ||
      typeof request?.agentId !== 'string' ||
      typeof request?.modelId !== 'string'
    ) {
      throw new Error('Invalid model request.')
    }
    return conversations.setModel(request)
  })

  ipcMain.handle('braid:prompt', (_event, request: PromptRequest) => {
    if (
      typeof request?.conversationId !== 'string' ||
      typeof request?.agentId !== 'string' ||
      typeof request?.text !== 'string'
    ) {
      throw new Error('Invalid prompt request.')
    }
    if (
      request.handoff !== undefined &&
      request.handoff !== null &&
      typeof request.handoff !== 'string'
    ) {
      throw new Error('Invalid handoff.')
    }
    return conversations.prompt(request)
  })

  ipcMain.handle('braid:cancel', (_event, conversationId: unknown) => {
    return conversations.cancel(requireId(conversationId))
  })

  ipcMain.handle(
    'braid:permission-response',
    (_event, decision: PermissionDecision) => {
      if (
        typeof decision?.requestId !== 'string' ||
        (decision.optionId !== null && typeof decision.optionId !== 'string')
      ) {
        throw new Error('Invalid permission response.')
      }
      conversations.respondPermission(decision)
    },
  )
}

function requireId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Conversation id is required.')
  }
  return value
}

app.setName('Braid')

app
  .whenReady()
  .then(async () => {
    const store = new ConversationStore(join(app.getPath('userData'), 'braid'))
    const conversations = new ConversationManager(
      store,
      {
        name: 'braid',
        title: 'Braid',
        version: app.getVersion(),
      },
      (event: BraidEvent) => send('braid:event', event),
    )
    await conversations.init()
    manager = conversations

    nativeTheme.on('updated', () => {
      const background = windowBackground()
      for (const window of BrowserWindow.getAllWindows()) {
        window.setBackgroundColor(background)
      }
    })

    registerIpc(conversations)
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
  .catch((error: unknown) => {
    console.error('[braid] startup failed', error)
    app.quit()
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void manager?.dispose()
})
