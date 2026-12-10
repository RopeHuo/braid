import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

/**
 * Electron-builder skips signing when no Developer ID identity is available.
 * On Apple Silicon the app bundle still needs a valid signature to run, so
 * fall back to an ad-hoc signature. When a Developer ID is present, skip this
 * and let electron-builder sign and notarize the bundle normally.
 */
export default async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  if (process.env.CSC_LINK || process.env.CSC_NAME) return

  if (process.env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') {
    try {
      const identities = execFileSync(
        'security',
        ['find-identity', '-v', '-p', 'codesigning'],
        { encoding: 'utf8' },
      )
      if (identities.includes('Developer ID Application')) return
    } catch {
      // Fall through to the ad-hoc signature.
    }
  }

  const appPath = join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  )

  execFileSync(
    'codesign',
    [
      '--force',
      '--deep',
      '--sign',
      '-',
      '--options',
      'runtime',
      '--entitlements',
      'packaging/entitlements.mac.adhoc.plist',
      appPath,
    ],
    { stdio: 'inherit' },
  )

  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], {
    stdio: 'inherit',
  })
}
