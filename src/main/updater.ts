import { BrowserWindow, app, dialog } from 'electron'
import type {
  ProgressInfo,
  UpdateDownloadedEvent,
  UpdateInfo,
} from 'electron-updater'
import type {
  SparkleBridge,
  SparkleBridgeEvent,
} from 'electron-sparkle-updater'
import type { UpdateStatus } from '../shared/types'

const FEED_URL =
  process.env.BRAID_SPARKLE_FEED_URL ??
  'https://github.com/RopeHuo/braid/releases/latest/download/appcast.xml'
const PUBLIC_KEY =
  process.env.BRAID_SPARKLE_PUBLIC_KEY ??
  'Q9U7ivkJcDDCeI18Y5k2eS9ddQRYnNyApUumOTBGCDQ='
const CHECK_INTERVAL = 4 * 60 * 60 * 1000

type UpdateBackend = {
  check: () => void | Promise<void>
  install: () => void
  installOnQuit?: () => void
  dispose: () => void
}

let backend: UpdateBackend | null = null
let status: UpdateStatus = { state: 'idle' }
let currentVersion: string | null = null
let manualCheck = false
let checking = false
let initialized = false
let checkTimer: NodeJS.Timeout | null = null
let initialTimer: NodeJS.Timeout | null = null
let sendStatus: (status: UpdateStatus) => void = () => undefined

export function getUpdateStatus(): UpdateStatus {
  return status
}

export async function initUpdater(
  send: (status: UpdateStatus) => void,
): Promise<void> {
  sendStatus = send
  if (initialized || !app.isPackaged) return
  if (process.platform !== 'darwin' && process.platform !== 'win32') return
  initialized = true

  app.once('will-quit', () => {
    if (initialTimer) {
      clearTimeout(initialTimer)
      initialTimer = null
    }
    if (checkTimer) {
      clearInterval(checkTimer)
      checkTimer = null
    }
    backend?.dispose()
    backend = null
  })

  if (process.platform === 'darwin') {
    await initSparkle()
  } else {
    await initWindows()
  }

  if (!backend) return
  initialTimer = setTimeout(() => checkForUpdates(false), 10_000)
  checkTimer = setInterval(() => checkForUpdates(false), CHECK_INTERVAL)
}

async function initSparkle(): Promise<void> {
  let bridge: SparkleBridge | null = null
  try {
    const { loadSparkleBridgeForApp } = await import('electron-sparkle-updater')
    bridge = await loadSparkleBridgeForApp((message) => {
      console.log('[sparkle]', message)
    })
  } catch (error) {
    setStatus({ state: 'error', message: errorMessage(error) })
    return
  }

  if (!bridge) {
    setStatus({
      state: 'error',
      message: 'The macOS update bridge could not be loaded.',
    })
    return
  }

  if (!bridge.init({ appcastUrl: FEED_URL, publicEdKey: PUBLIC_KEY })) {
    setStatus({ state: 'error', message: 'Sparkle could not be initialized.' })
    return
  }

  const sparkle = bridge
  sparkle.setEventHandler(handleSparkleEvent)
  sparkle.setAutomaticChecks(false)

  backend = {
    check: () => sparkle.checkForUpdates(),
    install: () => sparkle.installUpdateNow(),
    installOnQuit: () => sparkle.installUpdateOnQuit(),
    dispose: () => sparkle.setEventHandler(null),
  }
}

async function initWindows(): Promise<void> {
  try {
    const updaterModule = (await import('electron-updater')) as typeof import('electron-updater') & {
      default?: typeof import('electron-updater')
    }
    // electron-updater exposes autoUpdater through a CJS getter, which Node's
    // ESM interop does not turn into a named export.
    const autoUpdater = (updaterModule.default ?? updaterModule).autoUpdater
    if (!autoUpdater) {
      throw new Error('electron-updater did not expose autoUpdater.')
    }
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false
    autoUpdater.disableWebInstaller = true
    autoUpdater.logger = console

    const onChecking = (): void => {
      setStatus({ state: 'checking' })
    }
    const onAvailable = (info: UpdateInfo): void => {
      currentVersion = info.version
      setStatus({ state: 'available', version: info.version })
    }
    const onProgress = (progress: ProgressInfo): void => {
      setStatus({
        state: 'downloading',
        version: currentVersion ?? '',
        percent: Math.max(0, Math.min(100, Math.round(progress.percent))),
        phase: 'download',
      })
    }
    const onDownloaded = (event: UpdateDownloadedEvent): void => {
      currentVersion = event.version ?? currentVersion
      checking = false
      manualCheck = false
      setStatus({ state: 'downloaded', version: currentVersion ?? '' })
    }
    const onNotAvailable = (): void => {
      checking = false
      currentVersion = null
      if (manualCheck) {
        setStatus({ state: 'not-available' })
        void showMessage(
          'info',
          'Braid is up to date.',
          `Version ${app.getVersion()}`,
        )
      } else {
        setStatus({ state: 'idle' })
      }
      manualCheck = false
    }
    const onError = (error: Error): void => {
      handleUpdateError(error)
    }

    autoUpdater.on('checking-for-update', onChecking)
    autoUpdater.on('update-available', onAvailable)
    autoUpdater.on('download-progress', onProgress)
    autoUpdater.on('update-downloaded', onDownloaded)
    autoUpdater.on('update-not-available', onNotAvailable)
    autoUpdater.on('error', onError)

    backend = {
      check: async () => {
        await autoUpdater.checkForUpdates()
      },
      install: () => autoUpdater.quitAndInstall(true, true),
      dispose: () => {
        autoUpdater.off('checking-for-update', onChecking)
        autoUpdater.off('update-available', onAvailable)
        autoUpdater.off('download-progress', onProgress)
        autoUpdater.off('update-downloaded', onDownloaded)
        autoUpdater.off('update-not-available', onNotAvailable)
        autoUpdater.off('error', onError)
      },
    }
  } catch (error) {
    setStatus({ state: 'error', message: errorMessage(error) })
  }
}

export function checkForUpdates(manual = true): void {
  if (!backend) {
    if (manual) {
      const detail =
        status.state === 'error'
          ? status.message
          : process.platform === 'darwin' || process.platform === 'win32'
            ? 'Run the packaged app to check for updates.'
            : 'Updates are not available on this platform.'
      void showMessage(
        'error',
        'Updates are not available in this build.',
        detail,
      )
    }
    return
  }

  if (checking || status.state === 'downloading' || status.state === 'downloaded') {
    return
  }

  checking = true
  manualCheck = manual
  currentVersion = null
  setStatus({ state: 'checking' })
  try {
    void Promise.resolve(backend.check()).catch((error: unknown) => {
      handleUpdateError(error)
    })
  } catch (error) {
    handleUpdateError(error)
  }
}

export function installUpdate(): void {
  if (!backend) return
  try {
    backend.install()
  } catch (error) {
    handleUpdateError(error)
  }
}

function handleSparkleEvent(event: SparkleBridgeEvent): void {
  switch (event.type) {
    case 'checking':
      setStatus({ state: 'checking' })
      break

    case 'update-available':
      currentVersion = event.version ?? null
      setStatus({ state: 'available', version: currentVersion ?? '' })
      break

    case 'download-progress': {
      if (!currentVersion) currentVersion = event.version ?? null
      setStatus({
        state: 'downloading',
        version: currentVersion ?? '',
        percent: Math.max(0, Math.min(100, Math.round(event.percent ?? 0))),
        phase: event.phase === 'apply' ? 'apply' : 'download',
      })
      break
    }

    case 'update-downloaded':
      currentVersion = event.version ?? currentVersion
      checking = false
      manualCheck = false
      setStatus({ state: 'downloaded', version: currentVersion ?? '' })
      backend?.installOnQuit?.()
      break

    case 'update-not-available':
      checking = false
      currentVersion = null
      if (manualCheck) {
        setStatus({ state: 'not-available' })
        void showMessage(
          'info',
          'Braid is up to date.',
          `Version ${app.getVersion()}`,
        )
      } else {
        setStatus({ state: 'idle' })
      }
      manualCheck = false
      break

    case 'error':
      handleUpdateError(event.message ?? 'Unknown update error.')
      break
  }
}

function handleUpdateError(error: unknown): void {
  const message = errorMessage(error)
  checking = false
  const wasManual = manualCheck
  manualCheck = false
  if (wasManual || currentVersion) {
    setStatus({ state: 'error', message })
  } else {
    setStatus({ state: 'idle' })
  }
  if (wasManual) {
    void showMessage('error', 'Could not check for updates.', message)
  }
}

function setStatus(next: UpdateStatus): void {
  status = next
  sendStatus(next)
}

async function showMessage(
  type: 'info' | 'error',
  message: string,
  detail: string,
): Promise<void> {
  const window =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  if (window) {
    await dialog.showMessageBox(window, {
      type,
      message,
      detail,
      buttons: ['OK'],
      noLink: true,
    })
  } else {
    await dialog.showMessageBox({
      type,
      message,
      detail,
      buttons: ['OK'],
      noLink: true,
    })
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
