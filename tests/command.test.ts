import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCommandInput } from '../src/main/acp'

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
