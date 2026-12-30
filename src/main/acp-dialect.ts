import type { SessionUpdate as V1SessionUpdate } from '@agentclientprotocol/sdk'
import type { SessionUpdate as V2SessionUpdate } from '@agentclientprotocol/sdk/experimental/v2'
import type {
  BraidSessionUpdate,
  ModelConfigOption,
  StopReason,
  UpsertContentBlock,
} from '../shared/types'

export type TranslatedV2Update =
  | { kind: 'events'; events: BraidSessionUpdate[] }
  | { kind: 'state'; state: string; stopReason: unknown }
  | { kind: 'drop' }

const KNOWN_STOP_REASONS = new Set([
  'end_turn',
  'max_tokens',
  'max_turn_requests',
  'refusal',
  'cancelled',
  'error',
])

export function isKnownStopReason(value: unknown): boolean {
  return value === null || value === undefined || KNOWN_STOP_REASONS.has(String(value))
}

export function mapStopReason(value: unknown): StopReason {
  if (value === null || value === undefined) return 'end_turn'
  switch (String(value)) {
    case 'end_turn':
    case 'max_tokens':
    case 'max_turn_requests':
    case 'refusal':
    case 'cancelled':
    case 'error':
      return String(value) as StopReason
    default:
      return 'error'
  }
}

export function readModelConfigV2(
  options: readonly unknown[] | null | undefined,
): ModelConfigOption | null {
  return readConfigOptionV2(options, 'model')
}

export function readThinkingConfigV2(
  options: readonly unknown[] | null | undefined,
): ModelConfigOption | null {
  return readConfigOptionV2(options, 'thought_level')
}

export function readConfigsV2(options: readonly unknown[] | null | undefined) {
  return {
    modelConfig: readModelConfigV2(options),
    thinkingConfig: readThinkingConfigV2(options),
  }
}

function readConfigOptionV2(
  options: readonly unknown[] | null | undefined,
  category: string,
): ModelConfigOption | null {
  const list = (options ?? []) as Array<Record<string, unknown>>
  const found = list.find(
    (item) => item.category === category && item.type === 'select',
  )
  if (!found) return null

  const option = found as unknown as {
    configId: string
    name: string
    currentValue: string
    options: readonly unknown[]
  }
  if (
    typeof option.configId !== 'string' ||
    typeof option.currentValue !== 'string' ||
    !Array.isArray(option.options)
  ) {
    return null
  }

  const entries: ModelConfigOption['options'] = []
  for (const rawItem of option.options) {
    const item = recordOf(rawItem)
    if (!item) continue
    const value = stringOf(item.value)
    const name = stringOf(item.name)
    if (value === undefined || name === undefined) {
      const groupName = stringOf(item.name)
      const children = Array.isArray(item.options) ? item.options : []
      if (groupName === undefined) continue
      for (const rawChild of children) {
        const child = recordOf(rawChild)
        const childValue = child ? stringOf(child.value) : undefined
        const childName = child ? stringOf(child.name) : undefined
        if (childValue === undefined || childName === undefined) continue
        entries.push({
          value: childValue,
          name: childName,
          description: stringOf(child?.description) ?? null,
          group: groupName,
        })
      }
      continue
    }
    entries.push({
      value,
      name,
      description: stringOf(item.description) ?? null,
      group: null,
    })
  }

  return {
    id: option.configId,
    name: option.name,
    currentValue: option.currentValue,
    options: entries,
  }
}

/**
 * Stateful v2 -> Braid translator. Tool-call content chunks and terminal
 * output are append-only on the wire but replace-on-update in the internal
 * model, so accumulation lives here, keyed by entity id.
 */
export class V2UpdateTranslator {
  private readonly toolContents = new Map<string, unknown[]>()
  private readonly seenTools = new Set<string>()
  private readonly terminalOutputs = new Map<string, string>()
  private readonly seenTerminals = new Set<string>()

  translate(update: V2SessionUpdate): TranslatedV2Update {
    const record = recordOf(update)
    const kind = record ? stringOf(record.sessionUpdate) : undefined
    if (!record || !kind) return { kind: 'drop' }

    switch (kind) {
      case 'state_update':
        return {
          kind: 'state',
          state: stringOf(record.state) ?? '',
          stopReason: record.stopReason,
        }

      case 'user_message':
      case 'agent_message':
      case 'agent_thought':
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: kind,
              messageId: stringOf(record.messageId) ?? '',
              content: (Array.isArray(record.content) ? record.content : []) as UpsertContentBlock[],
            },
          ],
        }

      case 'user_message_chunk':
      case 'agent_message_chunk':
      case 'agent_thought_chunk':
        return { kind: 'events', events: [update as unknown as BraidSessionUpdate] }

      case 'tool_call_update':
        return { kind: 'events', events: [this.toolCallUpdate(record)] }

      case 'tool_call_content_chunk': {
        const toolCallId = stringOf(record.toolCallId) ?? ''
        const content = record.content
        const accumulated = [...(this.toolContents.get(toolCallId) ?? [])]
        if (content !== undefined) accumulated.push(content)
        this.toolContents.set(toolCallId, accumulated)
        if (!this.seenTools.has(toolCallId)) {
          this.seenTools.add(toolCallId)
          return {
            kind: 'events',
            events: [
              v1ToolCall({
                toolCallId,
                title: '',
                status: 'in_progress',
                content: [...accumulated],
              }),
            ],
          }
        }
        return {
          kind: 'events',
          events: [
            v1ToolCallUpdate({ toolCallId, content: [...accumulated] }),
          ],
        }
      }

      case 'terminal_update':
        return { kind: 'events', events: [this.terminalUpdate(record)] }

      case 'terminal_output_chunk': {
        const terminalId = stringOf(record.terminalId) ?? ''
        const data = stringOf(recordOf(record.output)?.data) ?? ''
        const accumulated = (this.terminalOutputs.get(terminalId) ?? '') + data
        this.terminalOutputs.set(terminalId, accumulated)
        return {
          kind: 'events',
          events: [this.terminalEvent(terminalId, undefined, accumulated, undefined)],
        }
      }

      case 'plan_update': {
        const plan = recordOf(record.plan)
        if (!plan) return { kind: 'drop' }
        if (Array.isArray(plan.entries)) {
          return {
            kind: 'events',
            events: [
              {
                sessionUpdate: 'plan',
                entries: plan.entries,
              } as unknown as BraidSessionUpdate,
            ],
          }
        }
        if (typeof plan.content === 'string') {
          return {
            kind: 'events',
            events: [
              {
                sessionUpdate: 'plan_markdown',
                planId: stringOf(plan.planId) ?? '',
                content: plan.content,
              },
            ],
          }
        }
        return { kind: 'drop' }
      }

      case 'plan_removed':
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: 'plan_removed',
              planId: stringOf(record.planId) ?? '',
            } as unknown as BraidSessionUpdate,
          ],
        }

      case 'available_commands_update':
      case 'config_option_update':
      case 'session_info_update':
        return { kind: 'events', events: [update as unknown as BraidSessionUpdate] }

      case 'usage_update':
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: 'usage_update',
              used: record.used,
              size: record.size,
              cost: record.cost ?? null,
            } as unknown as BraidSessionUpdate,
          ],
        }

      case 'notice':
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: 'notice',
              severity: stringOf(record.severity) ?? 'info',
              title: stringOf(record.title) ?? '',
              description: stringOf(record.description) ?? null,
            } as unknown as BraidSessionUpdate,
          ],
        }

      case '_message_removed': {
        const messageId = stringOf(record.messageId)
        if (!messageId) return { kind: 'drop' }
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: '_message_removed',
              messageId,
              removed: typeof record.removed === 'number' ? record.removed : 1,
            },
          ],
        }
      }

      case '_notice': {
        const notice = recordOf(record.notice)
        const message = notice ? stringOf(notice.message) : undefined
        if (!notice || !message) return { kind: 'drop' }
        return {
          kind: 'events',
          events: [
            {
              sessionUpdate: 'notice',
              severity: stringOf(notice.level) ?? 'info',
              title: message,
              description: null,
            } as unknown as BraidSessionUpdate,
          ],
        }
      }

      default:
        return { kind: 'drop' }
    }
  }

  private toolCallUpdate(record: Record<string, unknown>): BraidSessionUpdate {
    const toolCallId = stringOf(record.toolCallId) ?? ''
    const content = Array.isArray(record.content) ? record.content : undefined
    if (content !== undefined) this.toolContents.set(toolCallId, [...content])

    if (!this.seenTools.has(toolCallId)) {
      this.seenTools.add(toolCallId)
      return v1ToolCall({
        toolCallId,
        title: stringOf(record.title) ?? stringOf(record.name) ?? '',
        kind: record.kind,
        status: record.status ?? 'pending',
        content: content ?? [],
        locations: Array.isArray(record.locations) ? record.locations : undefined,
        rawInput: record.rawInput,
        rawOutput: record.rawOutput,
      })
    }

    return v1ToolCallUpdate({
      toolCallId,
      title: record.title,
      kind: record.kind,
      status: record.status,
      content,
      locations: Array.isArray(record.locations) ? record.locations : undefined,
      rawInput: record.rawInput,
      rawOutput: record.rawOutput,
    })
  }

  private terminalUpdate(record: Record<string, unknown>): BraidSessionUpdate {
    const terminalId = stringOf(record.terminalId) ?? ''
    const output = recordOf(record.output)
    const snapshot = output ? stringOf(output.data) : undefined
    if (snapshot !== undefined) this.terminalOutputs.set(terminalId, snapshot)
    const accumulated = this.terminalOutputs.get(terminalId) ?? ''
    const exit = recordOf(record.exitStatus)
    const status = exit
      ? exit.exitCode === undefined || exit.exitCode === 0
        ? 'completed'
        : 'failed'
      : undefined
    return this.terminalEvent(
      terminalId,
      stringOf(record.title),
      accumulated,
      status,
    )
  }

  private terminalEvent(
    terminalId: string,
    title: string | undefined,
    output: string,
    status: string | undefined,
  ): BraidSessionUpdate {
    const toolCallId = `terminal:${terminalId}`
    const content = output
      ? [
          {
            type: 'content',
            content: { type: 'text', text: output },
          },
        ]
      : []
    if (!this.seenTerminals.has(terminalId)) {
      this.seenTerminals.add(terminalId)
      return v1ToolCall({
        toolCallId,
        title: title ?? 'Terminal',
        kind: 'execute',
        status: status ?? 'in_progress',
        content,
      })
    }
    return v1ToolCallUpdate({
      toolCallId,
      title,
      status,
      content: output ? content : undefined,
    })
  }
}

function v1ToolCall(fields: {
  toolCallId: string
  title: string
  kind?: unknown
  status?: unknown
  content?: unknown[]
  locations?: unknown[]
  rawInput?: unknown
  rawOutput?: unknown
}): BraidSessionUpdate {
  return {
    sessionUpdate: 'tool_call',
    toolCallId: fields.toolCallId,
    title: fields.title,
    kind: fields.kind,
    status: fields.status ?? 'pending',
    content: fields.content ?? [],
    locations: fields.locations,
    rawInput: fields.rawInput,
    rawOutput: fields.rawOutput,
  } as unknown as V1SessionUpdate
}

function v1ToolCallUpdate(fields: {
  toolCallId: string
  title?: unknown
  kind?: unknown
  status?: unknown
  content?: unknown
  locations?: unknown[]
  rawInput?: unknown
  rawOutput?: unknown
}): BraidSessionUpdate {
  const update: Record<string, unknown> = {
    sessionUpdate: 'tool_call_update',
    toolCallId: fields.toolCallId,
  }
  if (fields.title !== undefined) update.title = fields.title
  if (fields.kind !== undefined) update.kind = fields.kind
  if (fields.status !== undefined) update.status = fields.status
  if (fields.content !== undefined) update.content = fields.content
  if (fields.locations !== undefined) update.locations = fields.locations
  if (fields.rawInput !== undefined) update.rawInput = fields.rawInput
  if (fields.rawOutput !== undefined) update.rawOutput = fields.rawOutput
  return update as unknown as V1SessionUpdate
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
