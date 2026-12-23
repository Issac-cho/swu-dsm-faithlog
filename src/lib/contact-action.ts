import 'server-only'
import { cookies } from 'next/headers'
import { createClient } from '@/utils/supabase/server'
import { actionFailure, expectedActionError } from './action-errors'
import type { ActionFailureContext } from './error-record'

type Step = <T>(stage: ActionFailureContext['stage'], run: () => T | PromiseLike<T>) => Promise<T>

// One verified Auth lookup per action. RPC authorization and RLS still enforce access.
export async function contactAction<T>(operation: string, intent: 'read' | 'write', run: (db: Awaited<ReturnType<typeof createClient>>, userId: string, step: Step) => Promise<T>) {
  const context: ActionFailureContext = { intent, stage: 'client.create', mutationOutcome: 'not_started' }
  async function step<R>(stage: ActionFailureContext['stage'], execute: () => R | PromiseLike<R>): Promise<R> {
    context.stage = stage
    if (stage === 'db.mutation') context.mutationOutcome = 'unknown'
    const result = await execute()
    if (result && typeof result === 'object' && 'error' in result && result.error) throw result.error
    if (stage === 'db.mutation') context.mutationOutcome = 'succeeded'
    return result
  }
  try {
    const jar = await cookies()
    // Presence only: never copy cookie names/values or treat presence as authentication.
    context.hasSessionCookie = jar.getAll().some(cookie => /^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name) && !!cookie.value)
    const db = await createClient()
    const { data: { user } } = await step('auth.getUser', () => db.auth.getUser())
    if (!user) return expectedActionError('로그인이 필요합니다.')
    return await run(db, user.id, step)
  } catch (error) {
    return actionFailure(operation, error, context)
  }
}
