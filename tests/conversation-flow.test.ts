import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConversationManager } from '../src/main/conversations'
import { ConversationStore } from '../src/main/store'
import type { ConversationRecord, StoredTurn } from '../src/shared/types'

const roots: string[] = []
const mock = join(process.cwd(), 'scripts', 'mock-agent.mjs')
const clientInfo = { name: 'braid', title: 'Braid', version: 'test' }

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeManager(): Promise<{
  manager: ConversationManager
  store: ConversationStore
}> {
  const root = await mkdtemp(join(tmpdir(), 'braid-flow-'))
  roots.push(root)
  const store = new ConversationStore(root)
  await store.init()
  const manager = new ConversationManager(store, clientInfo, () => undefined)
  return { manager, store }
}

describe('conversation flow', () => {
  it(
    'runs turns across agents, briefs a new agent, and replays history',
    async () => {
      const { manager, store } = await makeManager()
      let reopenedManager: ConversationManager | null = null

      try {
        const created = await manager.createConversation({
          workspace: process.cwd(),
          command: `node ${mock} Alpha`,
        })
        const conversationId = created.conversation.conversation.id

        const first = await manager.prompt({
          conversationId,
          agentId: created.agent.id,
          text: 'First task: remember 11.',
        })
        expect(first.stopReason).toBe('end_turn')

        const beta = await manager.connectAgent({
          conversationId,
          command: `node ${mock} Beta`,
        })
        const secondTurn = await manager.prompt({
          conversationId,
          agentId: beta.agent.id,
          text: 'Second task: add 1.',
        })
        expect(secondTurn.stopReason).toBe('end_turn')

        const third = await manager.prompt({
          conversationId,
          agentId: created.agent.id,
          text: 'Third task: report the number.',
        })
        expect(third.stopReason).toBe('end_turn')

        const view = await manager.getConversation(conversationId)
        expect(view.conversation.title).toBe('First task: remember 11.')
        expect(view.conversation.turns).toHaveLength(3)
        expect(view.conversation.turns[0]?.handoff).toBeNull()
        expect(view.conversation.turns[1]?.handoff).toContain(
          'You are joining an existing conversation in Braid',
        )
        expect(view.conversation.turns[2]?.handoff).toContain(
          'The conversation continued while you were not the executing agent',
        )
        expect(view.conversation.turns[1]?.agentTitle).toBe('Mock Beta')

        const reply = view.conversation.turns[1]?.events.find(
          (event) =>
            event.sessionUpdate === 'agent_message_chunk' &&
            event.content.type === 'text' &&
            event.content.text.includes('context=brief'),
        )
        expect(reply).toBeDefined()

        await manager.dispose()

        reopenedManager = new ConversationManager(store, clientInfo, () => undefined)
        const reopened = await reopenedManager.getConversation(conversationId)
        expect(reopened.conversation.turns).toHaveLength(3)
        expect(reopened.conversation.turns[2]?.agentTitle).toBe('Mock Alpha')

        await reopenedManager.deleteConversation(conversationId)
        expect(await store.getConversation(conversationId)).toBeNull()
      } finally {
        await manager.dispose().catch(() => undefined)
        await reopenedManager?.dispose().catch(() => undefined)
      }
    },
    30_000,
  )

  it('marks an unfinished turn interrupted when the conversation is reopened', async () => {
    const { manager, store } = await makeManager()
    const now = new Date().toISOString()
    const turn: StoredTurn = {
      id: 'turn-1',
      index: 1,
      agentId: 'agent-a',
      agentTitle: 'Agent A',
      agentVersion: '1.0.0',
      modelId: null,
      prompt: 'unfinished task',
      handoff: null,
      events: [],
      stopReason: null,
      error: null,
      startedAt: now,
      finishedAt: null,
    }
    const record: ConversationRecord = {
      schemaVersion: 1,
      id: 'interrupted',
      title: 'Interrupted',
      workspace: process.cwd(),
      createdAt: now,
      updatedAt: now,
      lastAgentId: 'agent-a',
      turns: [turn],
      bindings: [
        {
          agentId: 'agent-a',
          sessionId: null,
          lastSeenTurn: 0,
          modelId: null,
          supportsResume: false,
          supportsLoad: false,
        },
      ],
    }
    await store.saveConversation(record)

    try {
      const view = await manager.getConversation('interrupted')
      expect(view.conversation.turns[0]?.finishedAt).not.toBeNull()
      expect(view.conversation.turns[0]?.error).toContain('restarted')
    } finally {
      await manager.dispose()
    }
  })
})
