import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeManagerBinDirs, parseCommandInput } from '../src/main/acp'

describe('parseCommandInput', () => {
  it('splits a POSIX command and keeps quoted arguments', () => {
    expect(parseCommandInput('opencode acp --name "two words"', 'darwin')).toEqual({
      command: 'opencode',
      args: ['acp', '--name', 'two words'],
    })
  })

  it('treats a backslash as an escape on POSIX', () => {
    expect(parseCommandInput('node /tmp/mock\\ agent.mjs', 'darwin')).toEqual({
      command: 'node',
      args: ['/tmp/mock agent.mjs'],
    })
  })

  it('keeps Windows path separators', () => {
    expect(
      parseCommandInput(
        '"C:\\Program Files\\nodejs\\node.exe" "C:\\agent dir\\mock.mjs"',
        'win32',
      ),
    ).toEqual({
      command: 'C:\\Program Files\\nodejs\\node.exe',
      args: ['C:\\agent dir\\mock.mjs'],
    })
  })

  it('expands a Windows home path', () => {
    expect(parseCommandInput('~\\agent.cmd', 'win32')).toEqual({
      command: join(homedir(), 'agent.cmd'),
      args: [],
    })
  })

  it('rejects an unterminated quote', () => {
    expect(() => parseCommandInput('opencode "acp', 'darwin')).toThrow(
      'unterminated',
    )
  })
})

describe('nodeManagerBinDirs', () => {
  it('enumerates existing version-manager bin dirs, newest nvm first', async () => {
    const home = await mkdtemp(join(tmpdir(), 'braid-path-'))
    try {
      const mkdirs = [
        '.nvm/versions/node/v20.11.0/bin',
        '.nvm/versions/node/v22.22.0/bin',
        '.nvm/versions/node/v22.22.0/other',
        '.fnm/node-versions/v24.0.0/installation/bin',
        '.volta/bin',
        '.nodenv/shims',
        '.local/share/mise/shims',
      ]
      for (const dir of mkdirs) {
        await mkdir(join(home, dir), { recursive: true })
      }
      await writeFile(join(home, '.nvm', 'versions', 'node', 'not-a-dir'), '')

      if (process.platform === 'win32') {
        expect(nodeManagerBinDirs(home)).not.toContain(
          join(home, '.nvm', 'versions', 'node', 'v22.22.0', 'bin'),
        )
        return
      }

      expect(nodeManagerBinDirs(home)).toEqual([
        join(home, '.nvm', 'versions', 'node', 'v22.22.0', 'bin'),
        join(home, '.nvm', 'versions', 'node', 'v20.11.0', 'bin'),
        join(home, '.fnm', 'node-versions', 'v24.0.0', 'installation', 'bin'),
        join(home, '.volta', 'bin'),
        join(home, '.nodenv', 'shims'),
        join(home, '.local', 'share', 'mise', 'shims'),
      ])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('returns nothing for a home without version managers', async () => {
    const home = await mkdtemp(join(tmpdir(), 'braid-path-empty-'))
    try {
      if (process.platform === 'win32') {
        // Program Files\nodejs is machine-wide and independent of the fixture home.
        expect(
          nodeManagerBinDirs(home).every((dir) => !dir.startsWith(home)),
        ).toBe(true)
        return
      }
      expect(nodeManagerBinDirs(home)).toEqual([])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})
