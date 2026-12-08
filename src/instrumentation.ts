import type { Instrumentation } from 'next'
import { logServerFailure } from '@/lib/server-errors'

export const onRequestError: Instrumentation.onRequestError = (error, _request, context) => {
  const digest = typeof error === 'object' && error !== null && 'digest' in error && typeof error.digest === 'string' ? error.digest : undefined
  logServerFailure(`request.${context.routeType}`, error, digest, context.routePath)
}
