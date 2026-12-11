export type MaintenanceMode = 'off' | 'locked' | 'verify'
export const maintenanceMessage = '서비스 점검 중입니다. 잠시 후 다시 이용해주세요.'

export function maintenanceConfig(env = process.env) {
  const value = env.MAINTENANCE_MODE ?? 'off'
  const mode: MaintenanceMode = value === 'off' || value === 'verify' ? value : 'locked'
  return {
    mode,
    message: env.MAINTENANCE_MESSAGE || '더 안정적인 서비스를 위해 점검하고 있어요.',
    start: validDate(env.MAINTENANCE_START_AT),
    end: validDate(env.MAINTENANCE_END_AT),
  }
}

function validDate(value?: string) {
  return value && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null
}

export function maintenanceError() {
  return Object.assign(new Error(maintenanceMessage), { code: 'APP_MAINTENANCE' })
}

export const maintenanceHeaders = { 'Cache-Control': 'no-store, max-age=0', 'Retry-After': '300' }
