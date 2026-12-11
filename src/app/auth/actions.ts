'use server'

import { actionFailure, isSignedOutError } from '@/lib/action-errors'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { detachPushDevice } from '@/lib/notifications-server'
import { maintenanceConfig, maintenanceError } from '@/lib/maintenance'
import { assertMaintenanceAccess } from '@/lib/maintenance-server'
import { cookies } from 'next/headers'

export async function login(formData: FormData) {
  try {
    if (maintenanceConfig().mode === 'locked') throw maintenanceError()
    const supabase = await createClient({ authOnly: true })
    await assertMaintenanceAccess(supabase, true)

    const email = formData.get('email') as string
    const password = formData.get('password') as string

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    })

    if (error) {
      return actionFailure('login', error)
    }

    try { await assertMaintenanceAccess(supabase) }
    catch (error) {
      const jar = await cookies()
      for (const cookie of jar.getAll()) if (cookie.name.startsWith('sb-') && cookie.name.includes('-auth-token')) jar.delete(cookie.name)
      throw error
    }
    await detachPushDevice()
    revalidatePath('/app/dashboard', 'layout')
    const next = formData.get('next')
    const allowed = typeof next === 'string' && (/^\/app\/notifications\/open\?(campaign|item|event)=[0-9a-f-]{36}$/i.test(next) || /^\/app\/operator\/analytics\?days=30&q=FL-(temporary|configuration|unexpected)-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}#error-records$/i.test(next))
    redirect(allowed ? next : '/app/dashboard')
  } catch (error) {
    return actionFailure('login', error)
  }
}

export async function signup(formData: FormData) {
  try {
    const supabase = await createClient()

    const email = formData.get('email') as string
    const password = formData.get('password') as string
    const name = formData.get('name') as string

    const origin = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'

    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          name,
        },
        emailRedirectTo: `${origin}/auth/callback`,
      },
    })

    if (error) {
      return actionFailure('signup', error)
    }

    await detachPushDevice()
    revalidatePath('/app/dashboard', 'layout')
    redirect('/app/dashboard')
  } catch (error) {
    return actionFailure('signup', error)
  }
}

export async function logout() {
  try {
    if (maintenanceConfig().mode !== 'off') {
      const jar = await cookies()
      for (const cookie of jar.getAll()) if (cookie.name.startsWith('sb-') && cookie.name.includes('-auth-token')) jar.delete(cookie.name)
      redirect('/maintenance')
    }
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError && !isSignedOutError(authError)) return actionFailure('logout.preflight.auth', authError)
    if (user) await detachPushDevice(user.id)
    const { error } = await supabase.auth.signOut()
    if (error) return actionFailure('logout', error)
    redirect('/login')
  } catch (error) {
    return actionFailure('logout', error)
  }
}
