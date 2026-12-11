import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { connection } from 'next/server'
import { assertMaintenanceAccess } from '@/lib/maintenance-server'
import { maintenanceConfig, maintenanceError } from '@/lib/maintenance'

export async function createClient(options?: { authOnly?: boolean }) {
  // Maintenance checks belong to requests, including when locked returns before cookies().
  await connection()
  if (!options?.authOnly && maintenanceConfig().mode === 'locked') throw maintenanceError()
  const cookieStore = await cookies()

  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing
            // user sessions.
          }
        },
      },
    }
  )
  if (!options?.authOnly) await assertMaintenanceAccess(client)
  return client
}
