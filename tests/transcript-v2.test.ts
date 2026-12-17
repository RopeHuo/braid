import { describe, expect, it } from 'vitest'
import {
  applyTranscriptUpdate,
  createTranscript,
  replayTranscript,
} from '../src/shared/transcript'
import type { BraidSessionUpdate } from '../src/shared/types'

function chunk(text: string, messageId = 'm1'): BraidSessionUpdate {
  return {
    sessionUpdate: 'agent_message_chunk',
    messageId,
    content: { type: 'text', text },
  }
}

describe('v2 transcript updates', () => {
  it('creates an assistant entry from an upsert', () => {
    const transcript = replayTranscript([
      {
        sessionUpdate: 'agent_message',
        messageId: 'm1',
        content: [
          { type: 'text', text: 'hello ' },
          { type: 'image', assetId: 'a1' },
          { type: 'text', text: 'world' },
        ],
      },
    ])

    expect(transcript.entries).toEqual([
      expect.objectContaining({
        kind: 'assistant',
        messageId: 'm1',
        text: 'hello world',
      }),
    ])
  })

  it('does not duplicate text when chunks precede the final upsert', () => {
    let state = createTranscript()
    state = applyTranscriptUpdate(state, chunk('hel'))
    state = applyTranscriptUpdate(state, chunk('lo'))
    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'agent_message',
      messageId: 'm1',
      content: [{ type: 'text', text: 'hello' }],
    })

    expect(state.entries).toHaveLength(1)
    expect(state.entries[0]).toMatchObject({ kind: 'assistant', text: 'hello' })
  })

  it('replaces edited text on a later upsert', () => {
    let state = createTranscript()
    state = applyTranscriptUpdate(state, chunk('first'))
    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'agent_message',
      messageId: 'm1',
      content: [{ type: 'text', text: 'corrected' }],
    })

    expect(state.entries[0]).toMatchObject({ text: 'corrected' })
  })

  it('appends chunks that arrive after an upsert', () => {
    let state = createTranscript()
    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'agent_message',
      messageId: 'm1',
      content: [{ type: 'text', text: 'base' }],
    })
    state = applyTranscriptUpdate(state, chunk(' + tail'))

    expect(state.entries).toHaveLength(1)
    expect(state.entries[0]).toMatchObject({ text: 'base + tail' })
  })

  it('removes a span of messages on _message_removed', () => {
    const transcript = replayTranscript([
      chunk('one', 'm1'),
      chunk('two', 'm2'),
      chunk('three', 'm3'),
      { sessionUpdate: '_message_removed', messageId: 'm2', removed: 2 },
    ])

    expect(transcript.entries.map((entry) => entry.kind)).toEqual(['assistant'])
    expect(transcript.entries[0]).toMatchObject({ text: 'one' })
  })

  it('sets and removes markdown plans', () => {
    let state = createTranscript()
    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'plan_markdown',
      planId: 'p1',
      content: '# steps',
    })
    expect(state.entries[0]).toEqual(
      expect.objectContaining({ kind: 'plan', markdown: '# steps' }),
    )

    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'plan_markdown',
      planId: 'p1',
      content: '# revised',
    })
    expect(state.entries).toHaveLength(1)
    expect(state.entries[0]).toMatchObject({ markdown: '# revised' })

    state = applyTranscriptUpdate(state, {
      sessionUpdate: 'plan_removed',
      planId: 'p1',
    } as BraidSessionUpdate)
    expect(state.entries).toHaveLength(0)
  })
})
