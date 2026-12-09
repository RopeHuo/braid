import { describe, expect, it } from 'vitest'
import {
  buildDelta,
  buildFullBrief,
  composePrompt,
  deriveTitle,
} from '../src/main/handoff'
import type { ConversationRecord, StoredTurn } from '../src/shared/types'

function turn(
  index: number,
  agentId: string,
  agentTitle: string,
  prompt: string,
  reply: string,
): StoredTurn {
  return {
    id: `turn-${index}`,
    index,
    agentId,
    agentTitle,
    agentVersion: '1.0.0',
    modelId: null,
    prompt,
    handoff: null,
    events: [
      {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: reply },
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: `tool-${index}`,
        title: `Edit file ${index}.ts`,
        kind: 'edit',
        status: 'completed',
      },
    ],
    stopReason: 'end_turn',
    error: null,
    startedAt: `2026-12-09T10:0${index}:00.000Z`,
    finishedAt: `2026-12-09T10:0${index}:30.000Z`,
  }
}

function conversation(turns: StoredTurn[]): ConversationRecord {
  return {
    schemaVersion: 1,
    id: 'conversation',
    title: 'Ship the release',
    workspace: '/tmp/project',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt: '2026-12-09T10:10:00.000Z',
    lastAgentId: 'agent-b',
    turns,
    bindings: [],
  }
}

const turns = [
  turn(1, 'agent-a', 'OpenCode', 'Draft the plan', 'Plan drafted.'),
  turn(2, 'agent-b', 'Claude', 'Implement step one', 'Step one implemented.'),
  turn(3, 'agent-a', 'OpenCode', 'Fix the test', 'Test fixed.'),
]

describe('handoff', () => {
  it('builds a full brief from every previous turn', () => {
    const brief = buildFullBrief(conversation(turns))
    expect(brief).not.toBeNull()
    expect(brief).toContain('Ship the release')
    expect(brief).toContain('/tmp/project')
    expect(brief).toContain('Draft the plan')
    expect(brief).toContain('Step one implemented.')
    expect(brief).toContain('Test fixed.')
    expect(brief).toContain('Edit file 2.ts')
  })

  it('builds a delta from turns the agent has not seen', () => {
    const delta = buildDelta(turns, 2)
    expect(delta).toContain('Fix the test')
    expect(delta).not.toContain('Draft the plan')
    expect(delta).not.toContain('Implement step one')
  })

  it('returns no delta when the agent is caught up or has no history', () => {
    expect(buildDelta(turns, 3)).toBeNull()
    expect(buildDelta([], 0)).toBeNull()
    expect(buildFullBrief(conversation([]))).toBeNull()
  })

  it('appends the user request after the context', () => {
    expect(composePrompt(null, 'Do it')).toBe('Do it')
    const composed = composePrompt('Shared context', 'Do it')
    expect(composed).toContain('Shared context')
    expect(composed).toContain('User request:\nDo it')
  })

  it('derives a short title from the first line', () => {
    expect(deriveTitle('  Fix the login bug  ')).toBe('Fix the login bug')
    expect(deriveTitle('')).toBe('New conversation')
    expect(deriveTitle('x'.repeat(80))).toHaveLength(58)
  })
})
