import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

if (process.platform !== 'win32') {
  console.log('Skipping the packaged Windows updater smoke test.')
  process.exit(0)
}

const root = process.cwd()
const appDir = join(root, 'dist', 'win-unpacked')
const executablePath = join(appDir, 'Braid.exe')
const uninstaller = join(appDir, 'Uninstall Braid.exe')
const userData = await mkdtemp(join(tmpdir(), 'braid-win-smoke-'))

await writeFile(uninstaller, '')

let app
try {
  app = await electron.launch({
    executablePath,
    args: [],
    cwd: root,
    env: { ...process.env, BRAID_USER_DATA: userData },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.getByText('Check for updates').waitFor({ timeout: 30000 })
  await page.waitForTimeout(2500)
  if (await page.getByText('Update failed').isVisible()) {
    throw new Error('the Windows updater failed to initialize')
  }
  console.log('packaged Windows app launched; updater idle after init')
} finally {
  await app?.close().catch(() => undefined)
  await rm(userData, { recursive: true, force: true }).catch(() => undefined)
  await rm(uninstaller, { force: true }).catch(() => undefined)
}
