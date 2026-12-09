import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import { AcpSession } from './acp'
import type {
  ConnectRequest,
  PermissionDecision,
  SessionEvent,
} from '../shared/types'

const session = new AcpSession({
  name: 'braid',
  title: 'Braid',
  version: app.getVersion(),
})

let mainWindow: BrowserWindow | null = null

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 720,
    minHeight: 520,
    show: false,
    backgroundColor: '#12110f',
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
    void session.disconnect()
    mainWindow = null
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

function registerIpc(): void {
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

  ipcMain.handle('braid:connect', async (_event, request: ConnectRequest) => {
    if (typeof request?.command !== 'string' || typeof request?.cwd !== 'string') {
      throw new Error('Invalid connection request.')
    }
    return session.connect(request, {
      onUpdate: (event: SessionEvent) => send('braid:update', event),
      onPermission: (permission) => send('braid:permission', permission),
      onPermissionResolved: (requestId) =>
        send('braid:permission-resolved', requestId),
      onExit: (exit) => send('braid:exit', exit),
      onLog: (line) => console.error('[agent]', line),
    })
  })

  ipcMain.handle('braid:prompt', async (_event, text: string) => {
    if (typeof text !== 'string' || !text.trim()) {
      throw new Error('Prompt is empty.')
    }
    return session.prompt(text)
  })

  ipcMain.handle('braid:cancel', () => session.cancel())
  ipcMain.handle('braid:disconnect', () => session.disconnect())

  ipcMain.handle(
    'braid:permission-response',
    (_event, decision: PermissionDecision) => {
      if (
        typeof decision?.requestId !== 'string' ||
        (decision.optionId !== null && typeof decision.optionId !== 'string')
      ) {
        throw new Error('Invalid permission response.')
      }
      session.respondPermission(decision)
    },
  )
}

app.setName('Braid')

app.whenReady().then(() => {
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void session.disconnect()
})
