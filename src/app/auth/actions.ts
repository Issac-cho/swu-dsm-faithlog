'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { detachPushDevice } from '@/lib/notifications-server'

export async function login(formData: FormData) {
  const supabase = await createClient()

  const email = formData.get('email') as string
  const password = formData.get('password') as string

  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    return { error: error.message }
  }

  await detachPushDevice()
  revalidatePath('/app/dashboard', 'layout')
  const next = formData.get('next')
  redirect(typeof next === 'string' && /^\/app\/notifications\/open\?(campaign|item)=[0-9a-f-]{36}$/i.test(next) ? next : '/app/dashboard')
}

export async function signup(formData: FormData) {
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
    return { error: error.message }
  }

  await detachPushDevice()
  revalidatePath('/app/dashboard', 'layout')
  redirect('/app/dashboard')
}

export async function logout() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) await detachPushDevice(user.id)
  await supabase.auth.signOut()
  redirect('/login')
}
