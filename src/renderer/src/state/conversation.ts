import type { PromptResponse, SessionUpdate, UsageUpdate } from '@agentclientprotocol/sdk'
import type { PermissionEvent, StoredTurn } from '../../../shared/types'
import {
  applyTranscriptUpdate,
  closeTranscriptStreams,
  replayTranscript,
  type Entry,
} from '../../../shared/transcript'

export type TurnView = {
  id: string
  index: number
  agentId: string
  agentTitle: string
  agentVersion: string
  modelId: string | null
  prompt: string
  handoff: string | null
  startedAt: string
  finishedAt: string | null
  stopReason: PromptResponse['stopReason'] | null
  error: string | null
  usage: UsageUpdate | null
  entries: Entry[]
}

export type ConversationState = {
  turns: TurnView[]
  running: boolean
  runningTurnId: string | null
  cancelling: boolean
  pendingPermissions: PermissionEvent[]
}

export const initialConversationState: ConversationState = {
  turns: [],
  running: false,
  runningTurnId: null,
  cancelling: false,
  pendingPermissions: [],
}

export type ConversationAction =
  | {
      type: 'load'
      turns: TurnView[]
      runningTurnId: string | null
      permissions: PermissionEvent[]
    }
  | { type: 'turn-started'; turn: StoredTurn }
  | { type: 'turn-update'; turnId: string; update: SessionUpdate }
  | {
      type: 'turn-finished'
      turnId: string
      stopReason: PromptResponse['stopReason'] | null
      finishedAt: string
      error: string | null
    }
  | { type: 'permission'; request: PermissionEvent }
  | { type: 'permission-cleared'; requestId: string }
  | { type: 'cancelling' }
  | { type: 'reset' }

export function conversationReducer(
  state: ConversationState,
  action: ConversationAction,
): ConversationState {
  switch (action.type) {
    case 'reset':
      return initialConversationState

    case 'load':
      return {
        ...initialConversationState,
        turns: action.turns,
        running: Boolean(action.runningTurnId),
        runningTurnId: action.runningTurnId,
        pendingPermissions: action.permissions ?? [],
      }

    case 'turn-started':
      return {
        ...state,
        turns: [
          ...state.turns.map(closeTurnStreams),
          turnFromStored(action.turn),
        ],
        running: true,
        runningTurnId: action.turn.id,
        cancelling: false,
      }

    case 'turn-update':
      return {
        ...state,
        turns: state.turns.map((turn) => applyTurnUpdate(turn, action.turnId, action.update)),
      }

    case 'turn-finished':
      return {
        ...state,
        turns: state.turns.map((turn) =>
          turn.id === action.turnId
            ? closeTurnStreams({
                ...turn,
                finishedAt: action.finishedAt,
                stopReason: action.stopReason,
                error: action.error,
              })
            : turn,
        ),
        running: false,
        runningTurnId: null,
        cancelling: false,
        pendingPermissions: [],
      }

    case 'permission':
      return {
        ...state,
        pendingPermissions: [...state.pendingPermissions, action.request],
      }

    case 'permission-cleared':
      return {
        ...state,
        pendingPermissions: state.pendingPermissions.filter(
          (request) => request.request.requestId !== action.requestId,
        ),
      }

    case 'cancelling':
      return { ...state, cancelling: true }
  }
}

export function replayTurn(turn: StoredTurn): TurnView {
  const transcript = replayTranscript(turn.events)
  const final = turn.finishedAt !== null
  return {
    id: turn.id,
    index: turn.index,
    agentId: turn.agentId,
    agentTitle: turn.agentTitle,
    agentVersion: turn.agentVersion,
    modelId: turn.modelId,
    prompt: turn.prompt,
    handoff: turn.handoff,
    startedAt: turn.startedAt,
    finishedAt: turn.finishedAt,
    stopReason: turn.stopReason,
    error: turn.error,
    usage: transcript.usage,
    entries: final
      ? closeTranscriptStreams(transcript).entries
      : transcript.entries,
  }
}

function turnFromStored(turn: StoredTurn): TurnView {
  const transcript = replayTranscript(turn.events)
  return {
    id: turn.id,
    index: turn.index,
    agentId: turn.agentId,
    agentTitle: turn.agentTitle,
    agentVersion: turn.agentVersion,
    modelId: turn.modelId,
    prompt: turn.prompt,
    handoff: turn.handoff,
    startedAt: turn.startedAt,
    finishedAt: turn.finishedAt,
    stopReason: turn.stopReason,
    error: turn.error,
    usage: transcript.usage,
    entries: transcript.entries,
  }
}

function applyTurnUpdate(
  turn: TurnView,
  turnId: string,
  update: SessionUpdate,
): TurnView {
  if (turn.id !== turnId) return turn
  const transcript = applyTranscriptUpdate(
    {
      entries: turn.entries,
      nextId: nextEntryId(turn.entries),
      usage: turn.usage,
    },
    update,
  )
  return {
    ...turn,
    entries: transcript.entries,
    usage: transcript.usage,
  }
}

function closeTurnStreams(turn: TurnView): TurnView {
  const state = closeTranscriptStreams({
    entries: turn.entries,
    nextId: nextEntryId(turn.entries),
    usage: turn.usage,
  })
  return { ...turn, entries: state.entries, usage: state.usage }
}

function nextEntryId(entries: Entry[]): number {
  let max = 0
  for (const entry of entries) {
    const value = Number(entry.id.slice('entry-'.length))
    if (Number.isFinite(value)) max = Math.max(max, value)
  }
  return max + 1
}
