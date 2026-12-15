export type ClosureStatus = {
  state: 'active' | 'scheduled' | 'cancelled' | 'deleting' | 'failed' | 'deleted'
  dueAt: string | null
  requestId: string | null
  name: string | null
  canManage: boolean
  members: number | null
  expired: boolean
  ready: boolean
  attempts: number | null
  reference: string | null
}

export function closureFrozen(status: ClosureStatus | null) {
  return !!status && !['active', 'cancelled'].includes(status.state)
}

export function closureTime(value: string | null) {
  return value ? new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(new Date(value)) : ''
}

export function closureFingerprint(status: ClosureStatus | null, blocked: boolean, community: string | null) {
  return JSON.stringify(blocked ? { blocked: true } : { community, state: status?.state || 'active', dueAt: status?.dueAt || null, expired: status?.expired || false, canManage: status?.canManage || false, ready: status?.ready || false })
}
