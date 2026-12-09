import type { ConversationRecord, StoredTurn } from '../shared/types'

const USER_LIMIT = 1200
const AGENT_LIMIT = 2400
const TOOL_LIMIT = 12

export function buildFullBrief(conversation: ConversationRecord): string | null {
  if (conversation.turns.length === 0) return null

  const lines = [
    'You are joining an existing conversation in Braid as the executing agent.',
    'Other agents may have worked on it before you. This brief is the shared record; it is not your private memory.',
    '',
    `Conversation: ${conversation.title}`,
    `Workspace: ${conversation.workspace}`,
    '',
    'What happened so far:',
  ]

  for (const turn of conversation.turns) {
    lines.push(formatTurn(turn))
  }

  return lines.join('\n').trim()
}

export function buildDelta(
  turns: StoredTurn[],
  lastSeenTurn: number,
): string | null {
  const unseen = turns.filter((turn) => turn.index > lastSeenTurn)
  if (unseen.length === 0) return null

  const lines = [
    'The conversation continued while you were not the executing agent.',
    'Here is what happened since your last turn:',
  ]

  for (const turn of unseen) {
    lines.push(formatTurn(turn))
  }

  return lines.join('\n').trim()
}

export function composePrompt(context: string | null, text: string): string {
  if (!context) return text
  return `${context}\n\nUser request:\n${text}`
}

function formatTurn(turn: StoredTurn): string {
  const request = truncate(turn.prompt.trim(), USER_LIMIT)
  const result = truncate(assistantText(turn), AGENT_LIMIT)
  const tools = toolSummary(turn)

  const lines = [`${turn.index}. User: ${indent(request)}`]
  if (result) {
    lines.push(`   ${turn.agentTitle}: ${indent(result)}`)
  } else if (turn.error) {
    lines.push(`   ${turn.agentTitle}: failed — ${truncate(turn.error, 600)}`)
  } else {
    lines.push(
      `   ${turn.agentTitle}: ${turn.stopReason ?? 'finished'} with no written reply`,
    )
  }
  if (tools) lines.push(`   Tools: ${tools}`)
  return lines.join('\n')
}

function assistantText(turn: StoredTurn): string {
  const parts: string[] = []
  for (const event of turn.events) {
    if (
      event.sessionUpdate === 'agent_message_chunk' &&
      event.content.type === 'text'
    ) {
      parts.push(event.content.text)
    }
  }
  return parts.join('').trim()
}

function toolSummary(turn: StoredTurn): string | null {
  const seen = new Map<string, string>()
  for (const event of turn.events) {
    if (event.sessionUpdate === 'tool_call') {
      seen.set(event.toolCallId, event.title)
    } else if (event.sessionUpdate === 'tool_call_update' && event.title) {
      seen.set(event.toolCallId, event.title)
    }
  }
  if (seen.size === 0) return null
  const titles = [...seen.values()].slice(0, TOOL_LIMIT)
  const extra = seen.size - titles.length
  return `${titles.join('; ')}${extra > 0 ? `; +${extra} more` : ''}`
}

function truncate(value: string, limit: number): string {
  if (value.length <= limit) return value
  return `${value.slice(0, limit).trimEnd()}…`
}

function indent(value: string): string {
  return value.replaceAll('\n', '\n   ')
}

export function deriveTitle(prompt: string): string {
  const firstLine = prompt.trim().split('\n')[0]?.trim() ?? ''
  if (!firstLine) return 'New conversation'
  return firstLine.length > 60 ? `${firstLine.slice(0, 57).trimEnd()}…` : firstLine
}
