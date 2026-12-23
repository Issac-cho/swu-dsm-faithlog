// Shared allowlists only. No URLs, headers, user identifiers or free-form error text.
export const validTelemetryId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
export const safeDeploymentId = (value: unknown): string => typeof value === 'string' && /^(dpl_[A-Za-z0-9]{1,80}|[0-9a-f]{7,40})$/i.test(value) ? value : 'unknown'
export function clientDeploymentId() {
  try { return safeDeploymentId(process.env.NEXT_PUBLIC_FAITHLOG_DEPLOYMENT_ID) } catch { return 'unknown' }
}
export function serverDeploymentId() {
  try { return safeDeploymentId(process.env.VERCEL_DEPLOYMENT_ID || process.env.NEXT_PUBLIC_FAITHLOG_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA) } catch { return 'unknown' }
}
export type RequestObservation = {
  kind: 'server_action' | 'route_data' | 'asset' | 'api' | 'fetch' | 'unknown'
  measurement: 'action_total' | 'fetch_headers' | 'resource' | 'unknown'
  durationMs: number | null
  httpStatus: number | null
  serverDeploymentId: string
  ageMs?: number
}
export type BrowserDiagnostics = {
  pageId: string
  errorIndex: number
  online: boolean | null
  visibility: 'visible' | 'hidden' | 'unknown'
  displayMode: 'browser' | 'standalone' | 'unknown'
  clientDeploymentId: string
  request: RequestObservation
  recentRequests: RequestObservation[]
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const integer = (value: unknown, max: number) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
const build = (value: unknown) => value === 'unknown' || typeof value === 'string' && safeDeploymentId(value) === value
function validRequest(value: unknown): value is RequestObservation {
  if (!object(value)) return false
  return Object.keys(value).every(key => ['kind', 'measurement', 'durationMs', 'httpStatus', 'serverDeploymentId', 'ageMs'].includes(key))
    && ['server_action', 'route_data', 'asset', 'api', 'fetch', 'unknown'].includes(String(value.kind))
    && ['action_total', 'fetch_headers', 'resource', 'unknown'].includes(String(value.measurement))
    && (value.durationMs === null || integer(value.durationMs, 120000))
    && (value.httpStatus === null || integer(value.httpStatus, 599) && Number(value.httpStatus) >= 100)
    && build(value.serverDeploymentId) && (value.ageMs === undefined || integer(value.ageMs, 10000))
}
export function validBrowserDiagnostics(value: unknown): value is BrowserDiagnostics {
  if (!object(value)) return false
  return Object.keys(value).every(key => ['pageId', 'errorIndex', 'online', 'visibility', 'displayMode', 'clientDeploymentId', 'request', 'recentRequests'].includes(key))
    && validTelemetryId(value.pageId) && integer(value.errorIndex, 1000)
    && (value.online === null || typeof value.online === 'boolean')
    && ['visible', 'hidden', 'unknown'].includes(String(value.visibility))
    && ['browser', 'standalone', 'unknown'].includes(String(value.displayMode))
    && build(value.clientDeploymentId) && validRequest(value.request)
    && Array.isArray(value.recentRequests) && value.recentRequests.length <= 5 && value.recentRequests.every(validRequest)
}
