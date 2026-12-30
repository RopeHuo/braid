import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  shell,
  type MenuItemConstructorOptions,
} from 'electron'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { ConversationManager } from './conversations'
import { ConversationStore } from './store'
import {
  checkForUpdates,
  getUpdateStatus,
  initUpdater,
  installUpdate,
} from './updater'
import type {
  BraidEvent,
  ConnectAgentRequest,
  CreateConversationRequest,
  PermissionDecision,
  PreviewHandoffRequest,
  PromptRequest,
  SetModelRequest,
  SetThinkingLevelRequest,
  UpdateStatus,
} from '../shared/types'

let mainWindow: BrowserWindow | null = null
let manager: ConversationManager | null = null

const userDataOverride = process.env['BRAID_USER_DATA']
if (userDataOverride) {
  app.setPath('userData', userDataOverride)
}

function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? '#12110f' : '#f3efe6'
}

function windowSymbolColor(): string {
  return nativeTheme.shouldUseDarkColors ? '#f2ece2' : '#191713'
}

function updatesSupported(): boolean {
  if (!app.isPackaged) return false
  if (process.platform === 'darwin') return true
  if (process.platform !== 'win32') return false

  // The portable zip has no uninstaller. Only the NSIS install can update in place.
  return existsSync(join(dirname(app.getPath('exe')), 'Uninstall Braid.exe'))
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 760,
    minHeight: 540,
    show: false,
    backgroundColor: windowBackground(),
    titleBarStyle:
      process.platform === 'darwin'
        ? 'hiddenInset'
        : process.platform === 'win32'
          ? 'hidden'
          : 'default',
    autoHideMenuBar: process.platform === 'win32',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 18, y: 18 } }
      : {}),
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: windowBackground(),
            symbolColor: windowSymbolColor(),
            height: 52,
          },
        }
      : {}),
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

function buildApplicationMenu(): void {
  const template: MenuItemConstructorOptions[] = []

  if (process.platform === 'darwin') {
    template.push({ role: 'appMenu' })
  }

  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: 'New Conversation',
      accelerator: 'CmdOrCtrl+N',
      click: () => send('braid:event', { type: 'new-conversation' }),
    },
    { type: 'separator' },
    process.platform === 'darwin' ? { role: 'close' } : { role: 'quit' },
  ]

  template.push(
    { label: 'File', submenu: fileSubmenu },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Check for Updates…',
          enabled: updatesSupported(),
          click: () => checkForUpdates(true),
        },
        { type: 'separator' },
        {
          label: 'Braid on GitHub',
          click: () => {
            void shell.openExternal('https://github.com/RopeHuo/braid')
          },
        },
      ],
    },
  )

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

async function showConversationMenu(
  conversations: ConversationManager,
  conversationId: string,
): Promise<void> {
  if (!mainWindow) return

  const view = await conversations.getConversation(conversationId)
  const { title, workspace } = view.conversation

  const revealLabel =
    process.platform === 'darwin'
      ? 'Reveal Workspace in Finder'
      : process.platform === 'win32'
        ? 'Reveal in Explorer'
        : 'Reveal in File Manager'

  const menu = Menu.buildFromTemplate([
    {
      label: 'Open',
      click: () =>
        send('braid:event', {
          type: 'open-conversation',
          conversationId,
        }),
    },
    { type: 'separator' },
    {
      label: revealLabel,
      click: () => {
        void shell.openPath(workspace)
      },
    },
    { type: 'separator' },
    {
      label: 'Delete Conversation…',
      click: () => {
        void deleteConversationWithConfirm(conversations, conversationId, title)
      },
    },
  ])

  menu.popup({ window: mainWindow })
}

async function deleteConversationWithConfirm(
  conversations: ConversationManager,
  conversationId: string,
  title: string,
): Promise<void> {
  if (!mainWindow) return

  const result = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Cancel', 'Delete'],
    defaultId: 0,
    cancelId: 0,
    message: `Delete “${title}”?`,
    detail: 'The local transcript will be removed. This cannot be undone.',
    noLink: true,
  })

  if (result.response === 1) {
    await conversations.deleteConversation(conversationId)
  }
}

function registerIpc(conversations: ConversationManager): void {
  ipcMain.handle('braid:bootstrap', () => ({
    home: app.getPath('home'),
    platform: process.platform,
    version: app.getVersion(),
    canUpdate: updatesSupported(),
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

  ipcMain.handle('braid:update-status', () => getUpdateStatus())
  ipcMain.handle('braid:check-updates', () => checkForUpdates(true))
  ipcMain.handle('braid:install-update', () => installUpdate())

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

  ipcMain.handle('braid:conversation-menu', (_event, conversationId: unknown) => {
    return showConversationMenu(conversations, requireId(conversationId))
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

  ipcMain.handle(
    'braid:set-thinking-level',
    (_event, request: SetThinkingLevelRequest) => {
      if (
        typeof request?.conversationId !== 'string' ||
        typeof request?.agentId !== 'string' ||
        typeof request?.level !== 'string'
      ) {
        throw new Error('Invalid thinking level request.')
      }
      return conversations.setThinkingLevel(request)
    },
  )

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

app.setAboutPanelOptions({
  applicationName: 'Braid',
  applicationVersion: app.getVersion(),
  version: app.getVersion(),
  copyright: 'MIT © RopeHuo',
  credits: 'One history. Any agent.',
})

app
  .whenReady()
  .then(async () => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.ropehuo.braid')
    }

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
        if (process.platform === 'win32') {
          window.setTitleBarOverlay({
            color: background,
            symbolColor: windowSymbolColor(),
            height: 52,
          })
        }
      }
    })

    buildApplicationMenu()
    registerIpc(conversations)
    createWindow()
    void initUpdater((status: UpdateStatus) => send('braid:update', status))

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
