import { execFileSync } from 'node:child_process'
import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = process.cwd()
const dryRun = process.argv.includes('--dry-run')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const repo = 'RopeHuo/braid'
const releaseNotes = join(root, 'release-notes', `${tag}.md`)
const archiveDir = join(root, 'dist', 'sparkle', version)
const keyFile = resolve(
  process.env.SPARKLE_ED_KEY_FILE ??
    join(homedir(), '.config', 'braid', 'sparkle-ed25519.key'),
)
const feedUrl = `https://github.com/${repo}/releases/latest/download/appcast.xml`
const downloadPrefix = `https://github.com/${repo}/releases/download/${tag}/`

const zip = join(root, 'dist', `Braid-${version}-arm64.zip`)
const dmg = join(root, 'dist', `Braid-${version}-arm64.dmg`)
const appcast = join(archiveDir, 'appcast.xml')

await mustExist(zip, 'Run `pnpm dist:mac` first.')
await mustExist(dmg, 'Run `pnpm dist:mac` first.')
await mustExist(releaseNotes, `Write release-notes/${tag}.md first.`)
await mustExist(keyFile, 'Sparkle private key is missing. Set SPARKLE_ED_KEY_FILE.')

await rm(archiveDir, { recursive: true, force: true })
await mkdir(archiveDir, { recursive: true })
await copyFile(zip, join(archiveDir, `Braid-${version}-arm64.zip`))
await copyFile(
  releaseNotes,
  join(archiveDir, `Braid-${version}-arm64.md`),
)

try {
  const response = await fetch(feedUrl)
  if (response.ok) {
    await writeFile(appcast, await response.text())
    console.log('Using the previous appcast as the update base.')
  } else if (response.status !== 404) {
    throw new Error(`Could not fetch the previous appcast (${response.status}).`)
  }
} catch (error) {
  if (error instanceof TypeError) {
    throw new Error(`Could not fetch the previous appcast: ${error.message}`)
  }
  throw error
}

execFileSync(
  'pnpm',
  [
    'exec',
    'electron-sparkle-updater',
    'generate-appcast',
    archiveDir,
    '--ed-key-file',
    keyFile,
    '--download-url-prefix',
    downloadPrefix,
    '--embed-release-notes',
    '--repo',
    repo,
    '--tag-prefix',
    'v',
  ],
  { cwd: root, stdio: 'inherit' },
)

const xml = await readFile(appcast, 'utf8')
if (!xml.includes(`<sparkle:version>${version}</sparkle:version>`)) {
  throw new Error(`The appcast does not contain version ${version}.`)
}
if (!xml.includes('sparkle:edSignature=')) {
  throw new Error('The appcast has no EdDSA signature.')
}

const assets = [zip, dmg, appcast]
const windowsExe = join(root, 'dist', `Braid-${version}-x64.exe`)
const windowsZip = join(root, 'dist', `Braid-${version}-x64.zip`)
const windowsBlockmap = `${windowsExe}.blockmap`
const latestYml = join(root, 'dist', 'latest.yml')

if (await exists(windowsExe)) {
  await mustExist(
    latestYml,
    'Download the Windows CI artifact (including latest.yml) into dist/.',
  )
  execFileSync('node', ['scripts/verify-windows-update.mjs'], {
    cwd: root,
    stdio: 'inherit',
  })
  assets.push(windowsExe)
  if (await exists(windowsBlockmap)) assets.push(windowsBlockmap)
  assets.push(latestYml)
} else if (await exists(latestYml)) {
  throw new Error(
    'dist/latest.yml is present but the Windows installer is missing.',
  )
}

if (await exists(windowsZip)) assets.push(windowsZip)

console.log(`\nAppcast ready: ${appcast}`)
console.log(`Feed URL: https://github.com/${repo}/releases/latest/download/appcast.xml`)

if (dryRun) {
  console.log('\nDry run. Assets that would be published:')
  for (const asset of assets) console.log(`  ${asset}`)
  process.exit(0)
}

execFileSync('git', ['fetch', 'origin', 'main'], { cwd: root, stdio: 'ignore' })
const head = git(['rev-parse', 'HEAD'])
const remote = git(['rev-parse', 'origin/main'])
if (head !== remote) {
  throw new Error(
    'main is not pushed. Push the release commit before publishing so the tag points at it.',
  )
}

const releaseExists = ghReleaseExists(tag)
if (releaseExists) {
  console.log(`\nUploading assets to existing release ${tag}.`)
  execFileSync(
    'gh',
    ['release', 'upload', tag, ...assets, '--repo', repo],
    { cwd: root, stdio: 'inherit' },
  )
  execFileSync(
    'gh',
    ['release', 'edit', tag, '--repo', repo, '--draft=false', '--latest'],
    { cwd: root, stdio: 'inherit' },
  )
} else {
  console.log(`\nCreating draft release ${tag}.`)
  execFileSync(
    'gh',
    [
      'release',
      'create',
      tag,
      ...assets,
      '--repo',
      repo,
      '--title',
      tag,
      '--notes-file',
      releaseNotes,
      '--target',
      head,
      '--draft',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  execFileSync(
    'gh',
    ['release', 'edit', tag, '--repo', repo, '--draft=false', '--latest'],
    { cwd: root, stdio: 'inherit' },
  )
}

console.log(`\nPublished ${tag}.`)
console.log(`https://github.com/${repo}/releases/tag/${tag}`)

async function mustExist(path, hint) {
  if (!(await exists(path))) throw new Error(`${path} is missing. ${hint}`)
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

function ghReleaseExists(tag) {
  try {
    execFileSync('gh', ['release', 'view', tag, '--repo', repo], {
      cwd: root,
      stdio: 'ignore',
    })
    return true
  } catch {
    return false
  }
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}
