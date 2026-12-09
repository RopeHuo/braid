import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AgentProfile,
  ConversationRecord,
  ConversationSummary,
} from '../shared/types'

type AgentsFile = {
  schemaVersion: 1
  agents: AgentProfile[]
}

type IndexFile = {
  schemaVersion: 1
  conversations: ConversationSummary[]
}

const SCHEMA_VERSION = 1

export class ConversationStore {
  private writes: Promise<unknown> = Promise.resolve()

  constructor(private readonly root: string) {}

  async init(): Promise<void> {
    await mkdir(this.root, { recursive: true })
    await mkdir(this.conversationsDir, { recursive: true })
  }

  async listConversations(): Promise<ConversationSummary[]> {
    try {
      const index = await this.readIndex()
      return [...index.conversations].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )
    } catch {
      return this.rebuildIndex()
    }
  }

  async getConversation(id: string): Promise<ConversationRecord | null> {
    try {
      const raw = await readFile(this.conversationFile(id), 'utf8')
      return parseConversation(raw, id)
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  }

  saveConversation(record: ConversationRecord): Promise<void> {
    return this.enqueue(async () => {
      await writeJson(this.conversationFile(record.id), record)

      const index = await this.readIndexOrEmpty()
      const summary = summarize(record)
      const existing = index.conversations.findIndex(
        (item) => item.id === record.id,
      )
      if (existing >= 0) index.conversations[existing] = summary
      else index.conversations.push(summary)
      await writeJson(this.indexFile, index)
    })
  }

  deleteConversation(id: string): Promise<void> {
    return this.enqueue(async () => {
      await unlink(this.conversationFile(id)).catch((error: unknown) => {
        if (!isMissing(error)) throw error
      })
      const index = await this.readIndexOrEmpty()
      index.conversations = index.conversations.filter((item) => item.id !== id)
      await writeJson(this.indexFile, index)
    })
  }

  async listAgents(): Promise<AgentProfile[]> {
    const file = await this.readAgents()
    return [...file.agents].sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt))
  }

  async getAgent(id: string): Promise<AgentProfile | null> {
    const file = await this.readAgents()
    return file.agents.find((agent) => agent.id === id) ?? null
  }

  saveAgent(agent: AgentProfile): Promise<void> {
    return this.enqueue(async () => {
      const file = await this.readAgents()
      const existing = file.agents.findIndex((item) => item.id === agent.id)
      if (existing >= 0) file.agents[existing] = agent
      else file.agents.push(agent)
      await writeJson(this.agentsFile, file)
    })
  }

  deleteAgent(id: string): Promise<void> {
    return this.enqueue(async () => {
      const file = await this.readAgents()
      file.agents = file.agents.filter((agent) => agent.id !== id)
      await writeJson(this.agentsFile, file)
    })
  }

  private async rebuildIndex(): Promise<ConversationSummary[]> {
    const names = await readdir(this.conversationsDir).catch(() => [] as string[])
    const conversations: ConversationSummary[] = []

    for (const name of names) {
      if (!name.endsWith('.json')) continue
      try {
        const raw = await readFile(join(this.conversationsDir, name), 'utf8')
        const record = parseConversation(raw, name.slice(0, -5))
        conversations.push(summarize(record))
      } catch {
        // Skip unreadable files; the index can be rebuilt later.
      }
    }

    conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    await writeJson(this.indexFile, {
      schemaVersion: SCHEMA_VERSION,
      conversations,
    } satisfies IndexFile)
    return conversations
  }

  private async readIndex(): Promise<IndexFile> {
    const raw = await readFile(this.indexFile, 'utf8')
    const parsed = JSON.parse(raw) as Partial<IndexFile>
    if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.conversations)) {
      throw new Error('Unsupported conversation index.')
    }
    return parsed as IndexFile
  }

  private async readIndexOrEmpty(): Promise<IndexFile> {
    try {
      return await this.readIndex()
    } catch {
      return { schemaVersion: SCHEMA_VERSION, conversations: [] }
    }
  }

  private async readAgents(): Promise<AgentsFile> {
    try {
      const raw = await readFile(this.agentsFile, 'utf8')
      const parsed = JSON.parse(raw) as Partial<AgentsFile>
      if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.agents)) {
        throw new Error('Unsupported agent list.')
      }
      return parsed as AgentsFile
    } catch (error) {
      if (isMissing(error) || error instanceof SyntaxError) {
        return { schemaVersion: SCHEMA_VERSION, agents: [] }
      }
      throw error
    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writes.then(task, task)
    this.writes = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  private get conversationsDir(): string {
    return join(this.root, 'conversations')
  }

  private get indexFile(): string {
    return join(this.root, 'index.json')
  }

  private get agentsFile(): string {
    return join(this.root, 'agents.json')
  }

  private conversationFile(id: string): string {
    return join(this.conversationsDir, `${id}.json`)
  }
}

export function summarize(record: ConversationRecord): ConversationSummary {
  const agents: ConversationSummary['agents'] = []
  const seen = new Set<string>()

  for (const binding of record.bindings) {
    if (seen.has(binding.agentId)) continue
    const fromTurn = [...record.turns]
      .reverse()
      .find((turn) => turn.agentId === binding.agentId)
    seen.add(binding.agentId)
    agents.push({
      id: binding.agentId,
      title: fromTurn?.agentTitle ?? binding.agentId,
    })
  }

  for (const turn of record.turns) {
    if (seen.has(turn.agentId)) continue
    seen.add(turn.agentId)
    agents.push({ id: turn.agentId, title: turn.agentTitle })
  }

  return {
    id: record.id,
    title: record.title,
    workspace: record.workspace,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    turnCount: record.turns.length,
    lastAgentId: record.lastAgentId,
    agents,
  }
}

function parseConversation(raw: string, fallbackId: string): ConversationRecord {
  const parsed = JSON.parse(raw) as Partial<ConversationRecord>
  if (
    parsed.schemaVersion !== SCHEMA_VERSION ||
    typeof parsed.id !== 'string' ||
    typeof parsed.title !== 'string' ||
    typeof parsed.workspace !== 'string' ||
    typeof parsed.createdAt !== 'string' ||
    typeof parsed.updatedAt !== 'string' ||
    !Array.isArray(parsed.turns) ||
    !Array.isArray(parsed.bindings)
  ) {
    throw new Error(`Unsupported conversation file: ${fallbackId}`)
  }
  return parsed as ConversationRecord
}

async function writeJson(file: string, value: unknown): Promise<void> {
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await rename(temp, file)
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  )
}
