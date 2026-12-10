#!/usr/bin/env node
/**
 * A minimal ACP agent for exercising Braid without a real agent.
 *
 *   node scripts/mock-agent.mjs Alpha
 *   node scripts/mock-agent.mjs Beta
 *
 * It reports which kind of context it received (plain, brief, delta) so agent
 * switching and handoff behavior is visible in the transcript. Add the word
 * "permission" to a prompt to exercise session/request_permission.
 */
import { Readable, Writable } from 'node:stream'
import {
  agent,
  ndJsonStream,
  PROTOCOL_VERSION,
} from '@agentclientprotocol/sdk'

const name = process.argv[2] || 'mock-agent'
const title = `Mock ${name}`
const sessionPrefix = `${name.toLowerCase()}-${process.pid}`
const cancelled = new Set()
let sessionSequence = 0

const app = agent({ name })
  .onNotification('session/cancel', ({ params }) => {
    cancelled.add(params.sessionId)
  })
  .onRequest('initialize', () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: {
      sessionCapabilities: { resume: {} },
    },
    agentInfo: { name, title, version: '0.1.0' },
  }))
  .onRequest('session/new', () => ({
    sessionId: `${sessionPrefix}-${++sessionSequence}`,
  }))
  .onRequest('session/resume', () => ({}))
  .onRequest('session/prompt', async ({ params, client }) => {
    const text = promptText(params.prompt)
    const mode = text.includes('You are joining an existing conversation in Braid')
      ? 'brief'
      : text.includes('The conversation continued while you were not the executing agent')
        ? 'delta'
        : 'plain'
    const request = text.includes('User request:')
      ? text.slice(text.lastIndexOf('User request:') + 'User request:'.length).trim()
      : text.trim()

    if (text.toLowerCase().includes('slow')) {
      for (let tick = 0; tick < 100; tick += 1) {
        if (cancelled.has(params.sessionId)) {
          cancelled.delete(params.sessionId)
          return { stopReason: 'cancelled' }
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }

    const toolCall = {
      toolCallId: `${sessionPrefix}-tool`,
      title: 'Read conversation context',
      kind: 'read',
      status: 'pending',
    }
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'tool_call', ...toolCall },
    })
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: toolCall.toolCallId,
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: mode } }],
      },
    })

    if (text.toLowerCase().includes('permission')) {
      const permission = await client.request('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: {
          ...toolCall,
          toolCallId: `${toolCall.toolCallId}-permission`,
          title: 'Edit src/example.ts',
          kind: 'edit',
          status: 'pending',
        },
        options: [
          { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
        ],
      })
      if (permission.outcome.outcome !== 'selected') {
        await client.notify('session/update', {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: `[${title}] permission denied.\n` },
          },
        })
        return { stopReason: 'cancelled' }
      }
    }

    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_thought_chunk',
        content: {
          type: 'text',
          text: `Context mode: ${mode}.${mode === 'plain' ? ' No handoff.' : ' Handoff received.'}`,
        },
      },
    })
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `[${title}] context=${mode}\n\n` },
      },
    })
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `Request: ${request.slice(0, 400)}` },
      },
    })

    if (/\b(markdown|code)\b/i.test(request)) {
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: {
            type: 'text',
            text: '\n\n```ts\nconst answer = 42\nconsole.log(`answer: ${answer}`)\n```\n',
          },
        },
      })
    }

    return { stopReason: 'end_turn' }
  })

const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin),
)
const connection = app.connect(stream)
connection.closed.finally(() => process.exit(0))

function promptText(prompt) {
  return prompt
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}
