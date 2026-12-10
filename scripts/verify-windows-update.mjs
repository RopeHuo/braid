import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const exeName = `Braid-${version}-x64.exe`
const exePath = join(root, 'dist', exeName)
const manifestPath = join(root, 'dist', 'latest.yml')
const updateConfigPath = join(
  root,
  'dist',
  'win-unpacked',
  'resources',
  'app-update.yml',
)

const manifest = await readFile(manifestPath, 'utf8')
const exe = await readFile(exePath)
const exeStat = await stat(exePath)

const manifestVersion = manifest.match(/^version:\s*(.+)$/m)?.[1]?.trim()
if (manifestVersion !== version) {
  throw new Error(
    `dist/latest.yml has version ${manifestVersion ?? '(missing)'}, expected ${version}.`,
  )
}

const manifestPathValue = manifest.match(/^path:\s*(.+)$/m)?.[1]?.trim()
if (manifestPathValue !== exeName) {
  throw new Error(
    `dist/latest.yml points at ${manifestPathValue ?? '(missing)'}, expected ${exeName}.`,
  )
}

const url = manifest.match(/^\s*-\s*url:\s*(.+)$/m)?.[1]?.trim()
if (url !== exeName) {
  throw new Error(
    `dist/latest.yml lists ${url ?? '(missing)'}, expected ${exeName}.`,
  )
}

const expectedSha512 = createHash('sha512').update(exe).digest('base64')
const sha512Values = [...manifest.matchAll(/^\s*sha512:\s*(\S+)$/gm)].map(
  (match) => match[1],
)
if (
  sha512Values.length === 0 ||
  sha512Values.some((value) => value !== expectedSha512)
) {
  throw new Error('dist/latest.yml does not match the Windows installer sha512.')
}

const sizes = [...manifest.matchAll(/^\s*size:\s*(\d+)$/gm)].map((match) =>
  Number(match[1]),
)
if (sizes.some((size) => size !== exeStat.size)) {
  throw new Error('dist/latest.yml does not match the Windows installer size.')
}

try {
  const config = await readFile(updateConfigPath, 'utf8')
  for (const line of ['provider: github', 'owner: RopeHuo', 'repo: braid']) {
    if (!config.includes(line)) {
      throw new Error(`app-update.yml is missing "${line}".`)
    }
  }
} catch (error) {
  if (error?.code !== 'ENOENT') throw error
}

console.log(`Windows update manifest OK: ${exeName} (${exeStat.size} bytes)`)
