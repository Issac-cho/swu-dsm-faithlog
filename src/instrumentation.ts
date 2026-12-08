import type { Instrumentation } from 'next'
import { buildServerFailure } from '@/lib/server-errors'
import { persistErrorRecord } from '@/lib/error-store'

export const onRequestError: Instrumentation.onRequestError = async (error, _request, context) => {
  const digest = typeof error === 'object' && error !== null && 'digest' in error && typeof error.digest === 'string' ? error.digest : undefined
  const record = buildServerFailure(`request.${context.routeType}`, error, digest, context.routePath)
  console.error(JSON.stringify(record))
  await persistErrorRecord(record)
}
