export function relativeTime(iso: string): string {
  const value = new Date(iso).getTime()
  if (!Number.isFinite(value)) return ''

  const seconds = Math.max(0, Math.round((Date.now() - value) / 1000))
  if (seconds < 60) return 'now'

  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`

  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`

  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d`

  const months = Math.round(days / 30)
  if (months < 12) return `${months}mo`

  return `${Math.round(months / 12)}y`
}
