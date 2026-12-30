import { describe, expect, it } from 'vitest'
import type { SessionUpdate as V2SessionUpdate } from '@agentclientprotocol/sdk/experimental/v2'
import {
  V2UpdateTranslator,
  mapStopReason,
  readModelConfigV2,
  readThinkingConfigV2,
} from '../src/main/acp-dialect'
import { readModelConfig, readThinkingConfig } from '../src/main/acp-v1'

function translate(
  translator: V2UpdateTranslator,
  update: Record<string, unknown>,
) {
  return translator.translate(update as unknown as V2SessionUpdate)
}

describe('V2UpdateTranslator', () => {
  it('forwards message upserts and chunks', () => {
    const translator = new V2UpdateTranslator()

    expect(
      translate(translator, {
        sessionUpdate: 'agent_message',
        messageId: 'm1',
        content: [{ type: 'text', text: 'hello' }],
      }),
    ).toEqual({
      kind: 'events',
      events: [
        {
          sessionUpdate: 'agent_message',
          messageId: 'm1',
          content: [{ type: 'text', text: 'hello' }],
        },
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: 'agent_message_chunk',
        messageId: 'm1',
        content: { type: 'text', text: ' world' },
      }),
    ).toEqual({
      kind: 'events',
      events: [
        {
          sessionUpdate: 'agent_message_chunk',
          messageId: 'm1',
          content: { type: 'text', text: ' world' },
        },
      ],
    })
  })

  it('classifies state updates instead of forwarding them', () => {
    const translator = new V2UpdateTranslator()

    expect(
      translate(translator, {
        sessionUpdate: 'state_update',
        state: 'idle',
        stopReason: 'cancelled',
      }),
    ).toEqual({ kind: 'state', state: 'idle', stopReason: 'cancelled' })
  })

  it('turns the first tool_call_update into a create and later ones into patches', () => {
    const translator = new V2UpdateTranslator()

    expect(
      translate(translator, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        title: 'Read file',
        kind: 'read',
        status: 'in_progress',
      }),
    ).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call',
          toolCallId: 't1',
          title: 'Read file',
          status: 'in_progress',
        }),
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't1',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'done' } }],
      }),
    ).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call_update',
          toolCallId: 't1',
          status: 'completed',
        }),
      ],
    })
  })

  it('uses the tool name as title when a v2 update carries no title', () => {
    const translator = new V2UpdateTranslator()

    // AI-Zen folds tool calls to {toolCallId, name, status, content} only.
    expect(
      translate(translator, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 't9',
        name: 'inspect_file',
        status: 'pending',
      }),
    ).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call',
          toolCallId: 't9',
          title: 'inspect_file',
        }),
      ],
    })
  })

  it('accumulates tool_call_content_chunk appends into snapshots', () => {
    const translator = new V2UpdateTranslator()
    const first = translate(translator, {
      sessionUpdate: 'tool_call_content_chunk',
      toolCallId: 't1',
      content: { type: 'content', content: { type: 'text', text: 'a' } },
    })
    const second = translate(translator, {
      sessionUpdate: 'tool_call_content_chunk',
      toolCallId: 't1',
      content: { type: 'content', content: { type: 'text', text: 'b' } },
    })

    expect(first).toMatchObject({
      kind: 'events',
      events: [{ sessionUpdate: 'tool_call' }],
    })
    expect(second).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call_update',
          content: [
            { type: 'content', content: { type: 'text', text: 'a' } },
            { type: 'content', content: { type: 'text', text: 'b' } },
          ],
        }),
      ],
    })
  })

  it('maps terminal output onto a synthetic tool entry', () => {
    const translator = new V2UpdateTranslator()

    const first = translate(translator, {
      sessionUpdate: 'terminal_output_chunk',
      terminalId: 'term1',
      output: { data: 'line1\n' },
    })
    const second = translate(translator, {
      sessionUpdate: 'terminal_update',
      terminalId: 'term1',
      output: { data: 'line1\nline2\n' },
      exitStatus: { exitCode: 0 },
    })

    expect(first).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call',
          toolCallId: 'terminal:term1',
          content: [
            { type: 'content', content: { type: 'text', text: 'line1\n' } },
          ],
        }),
      ],
    })
    expect(second).toEqual({
      kind: 'events',
      events: [
        expect.objectContaining({
          sessionUpdate: 'tool_call_update',
          toolCallId: 'terminal:term1',
          status: 'completed',
          content: [
            {
              type: 'content',
              content: { type: 'text', text: 'line1\nline2\n' },
            },
          ],
        }),
      ],
    })
  })

  it('maps plans, notices, usage, and message removal', () => {
    const translator = new V2UpdateTranslator()

    expect(
      translate(translator, {
        sessionUpdate: 'plan_update',
        plan: {
          type: 'items',
          planId: 'p1',
          entries: [{ content: 'step', priority: 'high', status: 'pending' }],
        },
      }),
    ).toEqual({
      kind: 'events',
      events: [
        {
          sessionUpdate: 'plan',
          entries: [{ content: 'step', priority: 'high', status: 'pending' }],
        },
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: 'plan_update',
        plan: { type: 'markdown', planId: 'p1', content: '# plan' },
      }),
    ).toEqual({
      kind: 'events',
      events: [
        { sessionUpdate: 'plan_markdown', planId: 'p1', content: '# plan' },
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: 'notice',
        severity: 'warning',
        title: 'Heads up',
        description: 'details',
      }),
    ).toEqual({
      kind: 'events',
      events: [
        {
          sessionUpdate: 'notice',
          severity: 'warning',
          title: 'Heads up',
          description: 'details',
        },
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: '_notice',
        notice: { level: 'error', code: 'x', message: 'broken' },
      }),
    ).toEqual({
      kind: 'events',
      events: [
        {
          sessionUpdate: 'notice',
          severity: 'error',
          title: 'broken',
          description: null,
        },
      ],
    })

    expect(
      translate(translator, {
        sessionUpdate: '_message_removed',
        messageId: 'm9',
        removed: 2,
      }),
    ).toEqual({
      kind: 'events',
      events: [
        { sessionUpdate: '_message_removed', messageId: 'm9', removed: 2 },
      ],
    })
  })

  it('drops variants Braid does not render', () => {
    const translator = new V2UpdateTranslator()

    for (const update of [
      { sessionUpdate: 'replay_complete' },
      { sessionUpdate: 'compaction_update', compactionId: 'c1' },
      { sessionUpdate: 'subagent_update', sessionId: 'child' },
      { sessionUpdate: '_handoff' },
    ]) {
      expect(translate(translator, update)).toEqual({ kind: 'drop' })
    }
  })
})

describe('config option readers', () => {
  const v2Options = [
    {
      type: 'select',
      configId: 'model',
      name: 'Model',
      category: 'model',
      currentValue: 'model-b',
      options: [
        { value: 'model-a', name: 'Model A' },
        { value: 'model-b', name: 'Model B' },
      ],
    },
    {
      type: 'select',
      configId: 'thinking',
      name: 'Thinking',
      category: 'thought_level',
      currentValue: 'high',
      options: [
        { value: 'default', name: 'Model default' },
        { value: 'high', name: 'High' },
      ],
    },
  ]

  it('extracts model and thinking options from the v2 shape', () => {
    expect(readModelConfigV2(v2Options)).toMatchObject({
      id: 'model',
      currentValue: 'model-b',
    })
    expect(readThinkingConfigV2(v2Options)).toEqual({
      id: 'thinking',
      name: 'Thinking',
      currentValue: 'high',
      options: [
        { value: 'default', name: 'Model default', description: null, group: null },
        { value: 'high', name: 'High', description: null, group: null },
      ],
    })
  })

  it('extracts model and thinking options from the v1 shape', () => {
    const v1Options = [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: 'model-a',
        options: [{ value: 'model-a', name: 'Model A' }],
      },
      {
        id: 'thinking',
        name: 'Thinking',
        category: 'thought_level',
        type: 'select',
        currentValue: 'low',
        options: [
          { value: 'default', name: 'Model default' },
          { value: 'low', name: 'Low' },
        ],
      },
    ]

    expect(readModelConfig(v1Options)?.currentValue).toBe('model-a')
    expect(readThinkingConfig(v1Options)).toMatchObject({
      id: 'thinking',
      currentValue: 'low',
    })
    expect(readThinkingConfig(v1Options)?.options.map((o) => o.value)).toEqual([
      'default',
      'low',
    ])
  })
})

describe('mapStopReason', () => {
  it('maps known v2 reasons and treats a missing reason as a normal finish', () => {
    expect(mapStopReason('end_turn')).toBe('end_turn')
    expect(mapStopReason('max_tokens')).toBe('max_tokens')
    expect(mapStopReason('cancelled')).toBe('cancelled')
    expect(mapStopReason('error')).toBe('error')
    expect(mapStopReason(undefined)).toBe('end_turn')
    expect(mapStopReason(null)).toBe('end_turn')
    expect(mapStopReason('_custom')).toBe('error')
    expect(mapStopReason('something_new')).toBe('error')
  })
})
