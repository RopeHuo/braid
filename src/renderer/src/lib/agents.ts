import type { AgentProfile, AgentRuntime, AgentStatus } from '../../../shared/types'

export function agentLabel(profile: AgentProfile): string {
  return profile.name ?? profile.command
}

export function agentSecondary(profile: AgentProfile): string {
  if (profile.name && profile.name !== profile.command) return profile.command
  return profile.version ? `v${profile.version}` : 'ACP'
}

export function statusClass(status: AgentStatus | undefined): string {
  switch (status) {
    case 'running':
      return 'bg-ember animate-pulse'
    case 'connecting':
      return 'bg-ember animate-pulse'
    case 'exited':
    case 'unavailable':
      return 'bg-danger'
    default:
      return 'bg-success'
  }
}

export function runtimeFor(
  runtimes: AgentRuntime[],
  agentId: string | null,
): AgentRuntime | null {
  if (!agentId) return null
  return runtimes.find((runtime) => runtime.agentId === agentId) ?? null
}

export function modelLabel(runtime: AgentRuntime | null): string {
  if (!runtime) return 'Default'
  if (runtime.models.length === 0) return 'Default'
  return (
    runtime.models.find((model) => model.value === runtime.modelId)?.name ??
    'Default'
  )
}
