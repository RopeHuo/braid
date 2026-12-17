import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = process.cwd()
const mock = join(root, 'scripts', 'mock-agent.mjs')
const require = createRequire(import.meta.url)
const executablePath = require('electron')

const userData = await mkdtemp(join(tmpdir(), 'braid-user-'))
const workspace = await mkdtemp(join(tmpdir(), 'braid workspace '))

let command = `node "${mock}" Smoke`
if (process.env.BRAID_SMOKE_AGENT_COMMAND) {
  command = process.env.BRAID_SMOKE_AGENT_COMMAND
} else if (process.platform === 'win32') {
  const wrapper = join(workspace, 'mock agent.cmd')
  await writeFile(wrapper, `@echo off\r\nnode "${mock}" %*\r\n`)
  command = `"${wrapper}" Smoke`
}

const env = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => value !== undefined),
)

let app
try {
  app = await electron.launch({
    executablePath,
    args: ['.'],
    cwd: root,
    env: { ...env, BRAID_USER_DATA: userData },
  })

  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')

  const theme = process.env.BRAID_SMOKE_THEME === 'dark' ? 'dark' : 'light'
  if (theme === 'dark') {
    await app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'dark'
    })
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(150)
  }

  await page.getByRole('button', { name: /Start conversation/ }).waitFor()

  await page.getByRole('button', { name: 'Edit' }).click()
  await page.locator('#workspace').fill(workspace)
  await page.locator('#agent').fill(command)
  await page.getByRole('button', { name: /Start conversation/ }).click()

  const composer = page.locator('textarea[aria-label="Message"]')
  await composer.waitFor({ timeout: 30000 })
  await composer.fill('Permission markdown smoke')
  await page.getByRole('button', { name: 'Send' }).click()

  await page.getByRole('button', { name: 'Allow once' }).waitFor({
    timeout: 30000,
  })
  await page.getByRole('button', { name: 'Allow once' }).click()
  await page.getByText('[Mock Smoke] context=plain').waitFor({
    timeout: 30000,
  })
  await page.locator('.code-block').waitFor({ timeout: 30000 })
  await page.locator('.code-block .hljs-keyword').first().waitFor()
  await page.getByRole('button', { name: 'Copy code' }).waitFor()

  const state = await app.evaluate(({ BrowserWindow, nativeTheme }) => {
    const window = BrowserWindow.getAllWindows()[0]
    return {
      platform: process.platform,
      overlayApi: typeof window?.setTitleBarOverlay === 'function',
      menuBarVisible: window?.isMenuBarVisible() ?? null,
      windowVisible: window?.isVisible() ?? null,
      dark: nativeTheme.shouldUseDarkColors,
    }
  })

  if (state.platform === 'win32' && !state.overlayApi) {
    throw new Error('Windows title bar overlay API is missing.')
  }

  await mkdir(join(root, 'dist', 'smoke'), { recursive: true })
  const screenshot = join(
    root,
    'dist',
    'smoke',
    `${state.platform}${theme === 'dark' ? '-dark' : ''}.png`,
  )
  await page.screenshot({ path: screenshot })
  await writeFile(
    join(root, 'dist', 'smoke', `${state.platform}.json`),
    `${JSON.stringify({ ...state, theme, command, screenshot }, null, 2)}\n`,
  )

  console.log(JSON.stringify({ ...state, theme, command, screenshot }, null, 2))
} finally {
  await app?.close().catch(() => undefined)
  await rm(userData, { recursive: true, force: true }).catch(() => undefined)
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined)
}
