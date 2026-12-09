import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ConversationStore, summarize } from '../src/main/store'
import type {
  AgentProfile,
  ConversationRecord,
  StoredTurn,
} from '../src/shared/types'

const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function makeStore(): Promise<{ store: ConversationStore; root: string }> {
  const root = await mkdtemp(join(tmpdir(), 'braid-store-'))
  roots.push(root)
  const store = new ConversationStore(root)
  await store.init()
  return { store, root }
}

function turn(index: number, agentId: string, prompt: string): StoredTurn {
  return {
    id: `turn-${index}`,
    index,
    agentId,
    agentTitle: agentId,
    agentVersion: '1.0.0',
    modelId: null,
    prompt,
    handoff: null,
    events: [
      {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `reply ${index}` },
      },
    ],
    stopReason: 'end_turn',
    error: null,
    startedAt: `2026-12-09T10:0${index}:00.000Z`,
    finishedAt: `2026-12-09T10:0${index}:30.000Z`,
  }
}

function conversation(
  id: string,
  updatedAt: string,
  turns: StoredTurn[] = [turn(1, 'agent-a', 'first prompt')],
): ConversationRecord {
  return {
    schemaVersion: 1,
    id,
    title: `Conversation ${id}`,
    workspace: '/tmp/project',
    createdAt: '2026-12-09T09:00:00.000Z',
    updatedAt,
    lastAgentId: turns[turns.length - 1]?.agentId ?? null,
    turns,
    bindings: [
      {
        agentId: 'agent-a',
        sessionId: 'session-a',
        lastSeenTurn: turns.length,
        modelId: null,
        supportsResume: true,
        supportsLoad: true,
      },
    ],
  }
}

describe('ConversationStore', () => {
  it('persists conversations and sorts the index by recency', async () => {
    const { store, root } = await makeStore()

    await store.saveConversation(conversation('older', '2026-12-09T10:00:00.000Z'))
    await store.saveConversation(conversation('newer', '2026-12-09T12:00:00.000Z'))

    const list = await store.listConversations()
    expect(list.map((item) => item.id)).toEqual(['newer', 'older'])
    expect(list[0]?.turnCount).toBe(1)

    const loaded = await store.getConversation('newer')
    expect(loaded?.turns[0]?.prompt).toBe('first prompt')
    expect(loaded?.bindings[0]?.sessionId).toBe('session-a')

    const files = await readdir(join(root, 'conversations'))
    expect(files.filter((file) => file.endsWith('.tmp'))).toEqual([])
    expect(files.sort()).toEqual(['newer.json', 'older.json'])
  })

  it('rebuilds a missing index from conversation files', async () => {
    const { store, root } = await makeStore()
    await store.saveConversation(conversation('one', '2026-12-09T10:00:00.000Z'))
    await rm(join(root, 'index.json'))

    const list = await store.listConversations()
    expect(list.map((item) => item.id)).toEqual(['one'])
    const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8')) as {
      schemaVersion: number
    }
    expect(index.schemaVersion).toBe(1)
  })

  it('deletes a conversation from disk and from the index', async () => {
    const { store } = await makeStore()
    await store.saveConversation(conversation('keep', '2026-12-09T10:00:00.000Z'))
    await store.saveConversation(conversation('drop', '2026-12-09T11:00:00.000Z'))

    await store.deleteConversation('drop')

    expect(await store.getConversation('drop')).toBeNull()
    expect((await store.listConversations()).map((item) => item.id)).toEqual([
      'keep',
    ])
  })

  it('persists agent profiles', async () => {
    const { store } = await makeStore()
    const agent: AgentProfile = {
      id: 'agent-a',
      command: 'opencode acp',
      name: 'OpenCode',
      version: '2.4.6',
      createdAt: '2026-12-09T09:00:00.000Z',
      lastUsedAt: '2026-12-09T10:00:00.000Z',
    }

    await store.saveAgent(agent)
    expect(await store.listAgents()).toEqual([agent])
    expect(await store.getAgent('agent-a')).toEqual(agent)

    await store.deleteAgent('agent-a')
    expect(await store.listAgents()).toEqual([])
  })

  it('summarizes agents from turns and bindings without duplicates', () => {
    const record = conversation('summary', '2026-12-09T12:00:00.000Z', [
      turn(1, 'agent-a', 'first'),
      { ...turn(2, 'agent-b', 'second'), agentTitle: 'Agent B' },
    ])
    const summary = summarize(record)
    expect(summary.agents.map((agent) => agent.title)).toEqual([
      'agent-a',
      'Agent B',
    ])
    expect(summary.lastAgentId).toBe('agent-b')
    expect(summary.turnCount).toBe(2)
  })
})
