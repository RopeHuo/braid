#!/usr/bin/env node
/**
 * A minimal ACP v2 agent for exercising Braid's v2 path without a real agent.
 *
 *   node scripts/mock-agent-v2.mjs Alpha
 *
 * Mirrors mock-agent.mjs (the v1 mock): it reports which kind of context it
 * received (plain, brief, delta) and exercises session/request_permission
 * when the prompt contains "permission". The prompt response returns as soon
 * as the user message is inserted; the turn then runs in the background and
 * ends with an idle state_update, as the v2 lifecycle requires.
 */
import { Readable, Writable } from 'node:stream'
import {
  agent,
  methods,
  ndJsonStream,
} from '@agentclientprotocol/sdk/experimental/v2'

const name = process.argv[2] || 'mock-agent'
const title = `Mock ${name}`
const sessionPrefix = `${name.toLowerCase()}-${process.pid}`
const cancelled = new Set()
let sessionSequence = 0
let messageSequence = 0

const MODELS = [
  { value: 'mock-model-a', name: 'Mock Model A' },
  { value: 'mock-model-b', name: 'Mock Model B' },
]
const THINKING = [
  { value: 'default', name: 'Model default', description: 'Use the model default' },
  { value: 'low', name: 'Low' },
  { value: 'high', name: 'High' },
]
const sessionConfigs = new Map()

function configOptionsOf(sessionId) {
  const current =
    sessionConfigs.get(sessionId) ?? { model: 'mock-model-a', thinking: 'default' }
  return [
    {
      type: 'select',
      configId: 'model',
      name: 'Model',
      category: 'model',
      currentValue: current.model,
      options: MODELS,
    },
    {
      type: 'select',
      configId: 'thinking',
      name: 'Thinking',
      category: 'thought_level',
      currentValue: current.thinking,
      options: THINKING,
    },
  ]
}

const app = agent({ name })
  .onNotification(methods.agent.session.cancel, ({ params }) => {
    cancelled.add(params.sessionId)
  })
  .onRequest(methods.agent.initialize, () => ({
    protocolVersion: 2,
    capabilities: { session: {} },
    info: { name, title, version: '0.1.0' },
  }))
  .onRequest(methods.agent.session.new, () => {
    const sessionId = `${sessionPrefix}-${++sessionSequence}`
    sessionConfigs.set(sessionId, { model: 'mock-model-a', thinking: 'default' })
    return { sessionId, configOptions: configOptionsOf(sessionId) }
  })
  .onRequest(methods.agent.session.resume, ({ params }) => ({
    configOptions: configOptionsOf(params.sessionId),
  }))
  .onRequest('session/set_config_option', ({ params }) => {
    if (params.type !== 'id') throw new Error('expected {type:"id", value}')
    const current =
      sessionConfigs.get(params.sessionId) ?? {
        model: 'mock-model-a',
        thinking: 'default',
      }
    if (params.configId === 'model') current.model = params.value
    else if (params.configId === 'thinking') current.thinking = params.value
    else throw new Error(`unknown configId ${params.configId}`)
    sessionConfigs.set(params.sessionId, current)
    return { configOptions: configOptionsOf(params.sessionId) }
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const text = promptText(params.prompt)
    const mode = text.includes('You are joining an existing conversation in Braid')
      ? 'brief'
      : text.includes('The conversation continued while you were not the executing agent')
        ? 'delta'
        : 'plain'
    const request = text.includes('User request:')
      ? text.slice(text.lastIndexOf('User request:') + 'User request:'.length).trim()
      : text.trim()

    const messageId = `${sessionPrefix}-user-${++messageSequence}`
    await notify(client, params.sessionId, {
      sessionUpdate: 'user_message',
      messageId,
      content: [{ type: 'text', text }],
    })
    await notify(client, params.sessionId, {
      sessionUpdate: 'state_update',
      state: 'running',
    })

    void runTurn(client, params.sessionId, text, mode, request).catch(
      (error) => console.error('[mock-agent-v2]', error),
    )
    return { messageId }
  })

const stream = ndJsonStream(
  Writable.toWeb(process.stdout),
  Readable.toWeb(process.stdin),
)
const connection = app.connect(stream)
connection.closed.finally(() => process.exit(0))

async function runTurn(client, sessionId, text, mode, request) {
  const finish = async (stopReason) => {
    await notify(client, sessionId, {
      sessionUpdate: 'state_update',
      state: 'idle',
      stopReason,
    })
  }
  const wasCancelled = () => {
    if (!cancelled.has(sessionId)) return false
    cancelled.delete(sessionId)
    return true
  }

  if (text.toLowerCase().includes('slow')) {
    for (let tick = 0; tick < 100; tick += 1) {
      if (wasCancelled()) {
        await finish('cancelled')
        return
      }
      await sleep(100)
    }
  }

  const toolCallId = `${sessionPrefix}-tool`
  await notify(client, sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    title: 'Read conversation context',
    kind: 'read',
    status: 'pending',
  })
  await notify(client, sessionId, {
    sessionUpdate: 'tool_call_update',
    toolCallId,
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: mode } }],
  })
  await notify(client, sessionId, {
    sessionUpdate: 'plan_update',
    plan: {
      type: 'items',
      planId: `${sessionPrefix}-plan`,
      entries: [
        { content: 'Read the context', priority: 'medium', status: 'completed' },
        { content: 'Answer the user', priority: 'medium', status: 'in_progress' },
      ],
    },
  })

  if (text.toLowerCase().includes('permission')) {
    const permission = await client.request(
      methods.client.session.requestPermission,
      {
        sessionId,
        title: 'Edit src/example.ts',
        subject: {
          type: 'tool_call',
          toolCall: {
            toolCallId: `${toolCallId}-permission`,
            title: 'Edit src/example.ts',
            kind: 'edit',
            status: 'pending',
          },
        },
        options: [
          { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
        ],
      },
    )
    if (permission.outcome.outcome !== 'selected') {
      await notify(client, sessionId, {
        sessionUpdate: 'agent_message_chunk',
        messageId: `${sessionPrefix}-msg-${++messageSequence}`,
        content: { type: 'text', text: `[${title}] permission denied.\n` },
      })
      await finish('cancelled')
      return
    }
  }

  if (wasCancelled()) {
    await finish('cancelled')
    return
  }

  const messageId = `${sessionPrefix}-msg-${++messageSequence}`
  await notify(client, sessionId, {
    sessionUpdate: 'agent_thought_chunk',
    messageId,
    content: {
      type: 'text',
      text: `Context mode: ${mode}.${mode === 'plain' ? ' No handoff.' : ' Handoff received.'}`,
    },
  })
  await notify(client, sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId,
    content: { type: 'text', text: `[${title}] context=${mode}\n\n` },
  })
  await notify(client, sessionId, {
    sessionUpdate: 'agent_message_chunk',
    messageId,
    content: { type: 'text', text: `Request: ${request.slice(0, 400)}` },
  })

  if (/\b(markdown|code)\b/i.test(request)) {
    await notify(client, sessionId, {
      sessionUpdate: 'agent_message_chunk',
      messageId,
      content: {
        type: 'text',
        text: '\n\n```ts\nconst answer = 42\nconsole.log(`answer: ${answer}`)\n```\n',
      },
    })
  }

  await notify(client, sessionId, {
    sessionUpdate: 'agent_message',
    messageId,
    content: [
      {
        type: 'text',
        text:
          `[${title}] context=${mode}\n\nRequest: ${request.slice(0, 400)}` +
          (/\b(markdown|code)\b/i.test(request)
            ? '\n\n```ts\nconst answer = 42\nconsole.log(`answer: ${answer}`)\n```\n'
            : ''),
      },
    ],
  })

  await finish(wasCancelled() ? 'cancelled' : 'end_turn')
}

function notify(client, sessionId, update) {
  return client.notify(methods.client.session.update, { sessionId, update })
}

function promptText(prompt) {
  return prompt
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
