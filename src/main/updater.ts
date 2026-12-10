import { BrowserWindow, app, dialog } from 'electron'
import {
  loadSparkleBridgeForApp,
  type SparkleBridge,
  type SparkleBridgeEvent,
} from 'electron-sparkle-updater'
import type { UpdateStatus } from '../shared/types'

const FEED_URL =
  process.env.BRAID_SPARKLE_FEED_URL ??
  'https://github.com/RopeHuo/braid/releases/latest/download/appcast.xml'
const PUBLIC_KEY =
  process.env.BRAID_SPARKLE_PUBLIC_KEY ??
  'Q9U7ivkJcDDCeI18Y5k2eS9ddQRYnNyApUumOTBGCDQ='
const CHECK_INTERVAL = 4 * 60 * 60 * 1000

let bridge: SparkleBridge | null = null
let status: UpdateStatus = { state: 'idle' }
let currentVersion: string | null = null
let manualCheck = false
let checking = false
let initialized = false
let checkTimer: NodeJS.Timeout | null = null
let sendStatus: (status: UpdateStatus) => void = () => undefined

export function getUpdateStatus(): UpdateStatus {
  return status
}

export async function initUpdater(
  send: (status: UpdateStatus) => void,
): Promise<void> {
  sendStatus = send
  if (initialized || process.platform !== 'darwin' || !app.isPackaged) return
  initialized = true

  bridge = await loadSparkleBridgeForApp((message) => {
    console.log('[sparkle]', message)
  })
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

  bridge.setEventHandler(handleEvent)
  bridge.setAutomaticChecks(false)

  app.once('will-quit', () => {
    if (checkTimer) {
      clearInterval(checkTimer)
      checkTimer = null
    }
    bridge?.setEventHandler(null)
  })

  setTimeout(() => checkForUpdates(false), 10_000)
  checkTimer = setInterval(() => checkForUpdates(false), CHECK_INTERVAL)
}

export function checkForUpdates(manual = true): void {
  if (!bridge) {
    if (manual) {
      void showMessage(
        'error',
        'Updates are not available in this build.',
        'Run the packaged macOS app to check for updates.',
      )
    }
    return
  }
  if (checking) return

  checking = true
  manualCheck = manual
  setStatus({ state: 'checking' })
  try {
    bridge.checkForUpdates()
  } catch (error) {
    handleEvent({ type: 'error', message: errorMessage(error) })
  }
}

export function installUpdate(): void {
  bridge?.installUpdateNow()
}

function handleEvent(event: SparkleBridgeEvent): void {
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
      bridge?.installUpdateOnQuit()
      break

    case 'update-not-available':
      checking = false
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

    case 'error': {
      const message = event.message ?? 'Unknown update error.'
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
      break
    }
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
