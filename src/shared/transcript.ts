import type {
  PlanEntry,
  SessionUpdate,
  ToolCallContent,
  ToolCallLocation,
  ToolCallStatus,
  ToolKind,
  UsageUpdate,
} from '@agentclientprotocol/sdk'

export type Entry =
  | {
      kind: 'assistant'
      id: string
      messageId: string | null
      text: string
      streaming: boolean
    }
  | {
      kind: 'thought'
      id: string
      messageId: string | null
      text: string
      streaming: boolean
    }
  | {
      kind: 'tool'
      id: string
      toolCallId: string
      title: string
      toolKind: ToolKind | null
      status: ToolCallStatus | null
      content: ToolCallContent[] | null
      locations: ToolCallLocation[] | null
    }
  | { kind: 'plan'; id: string; entries: PlanEntry[] }
  | {
      kind: 'notice'
      id: string
      severity: string
      title: string
      description: string | null
    }

export type Transcript = {
  entries: Entry[]
  nextId: number
  usage: UsageUpdate | null
}

export function createTranscript(): Transcript {
  return { entries: [], nextId: 1, usage: null }
}

export function replayTranscript(updates: SessionUpdate[]): Transcript {
  let state = createTranscript()
  for (const update of updates) {
    state = applyTranscriptUpdate(state, update)
  }
  return state
}

export function applyTranscriptUpdate(
  state: Transcript,
  update: SessionUpdate,
): Transcript {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk':
      return appendChunk(state, 'assistant', update)

    case 'agent_thought_chunk':
      return appendChunk(state, 'thought', update)

    case 'tool_call': {
      const existing = state.entries.findIndex(
        (entry) => entry.kind === 'tool' && entry.toolCallId === update.toolCallId,
      )
      const entry: Entry = {
        kind: 'tool',
        id: existing >= 0 ? state.entries[existing]!.id : nextId(state),
        toolCallId: update.toolCallId,
        title: update.title,
        toolKind: update.kind ?? null,
        status: update.status ?? 'pending',
        content: update.content ?? null,
        locations: update.locations ?? null,
      }
      const entries = closeStreams(state.entries)
      if (existing >= 0) entries[existing] = entry
      else entries.push(entry)
      return {
        ...state,
        entries,
        nextId: existing >= 0 ? state.nextId : state.nextId + 1,
      }
    }

    case 'tool_call_update': {
      const index = state.entries.findIndex(
        (entry) => entry.kind === 'tool' && entry.toolCallId === update.toolCallId,
      )
      if (index < 0) return state
      const current = state.entries[index]
      if (current?.kind !== 'tool') return state
      const entries = [...state.entries]
      entries[index] = {
        ...current,
        title: update.title ?? current.title,
        toolKind: update.kind ?? current.toolKind,
        status: update.status ?? current.status,
        content: update.content ?? current.content,
        locations: update.locations ?? current.locations,
      }
      return { ...state, entries }
    }

    case 'plan': {
      const index = state.entries.findIndex((entry) => entry.kind === 'plan')
      const entries = [...state.entries]
      const plan: Entry = { kind: 'plan', id: nextId(state), entries: update.entries }
      if (index >= 0) {
        plan.id = state.entries[index]!.id
        entries[index] = plan
        return { ...state, entries }
      }
      entries.push(plan)
      return { ...state, entries, nextId: state.nextId + 1 }
    }

    case 'notice':
      return {
        ...state,
        entries: [
          ...state.entries,
          {
            kind: 'notice',
            id: nextId(state),
            severity: update.severity,
            title: update.title,
            description: update.description ?? null,
          },
        ],
        nextId: state.nextId + 1,
      }

    case 'usage_update':
      return {
        ...state,
        usage: {
          used: update.used,
          size: update.size,
          cost: update.cost,
        },
      }

    default:
      return state
  }
}

export function closeTranscriptStreams(state: Transcript): Transcript {
  return { ...state, entries: closeStreams(state.entries) }
}

function appendChunk(
  state: Transcript,
  kind: 'assistant' | 'thought',
  update: Extract<
    SessionUpdate,
    { sessionUpdate: 'agent_message_chunk' | 'agent_thought_chunk' }
  >,
): Transcript {
  if (update.content.type !== 'text' || !update.content.text) return state

  const messageId = update.messageId ?? null
  const index = findStreamIndex(state.entries, kind, messageId)

  if (index >= 0) {
    const entries = [...state.entries]
    const current = entries[index]
    if (!current || (current.kind !== 'assistant' && current.kind !== 'thought')) {
      return state
    }
    entries[index] = { ...current, text: current.text + update.content.text }
    return { ...state, entries }
  }

  const entries = closeStreams(state.entries)
  entries.push({
    kind,
    id: nextId(state),
    messageId,
    text: update.content.text,
    streaming: true,
  })
  return { ...state, entries, nextId: state.nextId + 1 }
}

function findStreamIndex(
  entries: Entry[],
  kind: 'assistant' | 'thought',
  messageId: string | null,
): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (!entry || entry.kind !== kind || !entry.streaming) continue
    if (messageId && entry.messageId && entry.messageId !== messageId) continue
    return index
  }
  return -1
}

function closeStreams(entries: Entry[]): Entry[] {
  return entries.map((entry) => {
    if (entry.kind === 'assistant' || entry.kind === 'thought') {
      return entry.streaming ? { ...entry, streaming: false } : entry
    }
    return entry
  })
}

function nextId(state: Transcript): string {
  return `entry-${state.nextId}`
}
