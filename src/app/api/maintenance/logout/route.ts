import { cookies } from 'next/headers'
import { maintenanceHeaders } from '@/lib/maintenance'

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403 })
  const jar = await cookies()
  for (const cookie of jar.getAll()) {
    if (cookie.name.startsWith('sb-') && cookie.name.includes('-auth-token')) jar.delete(cookie.name)
  }
  return new Response(null, { status: 303, headers: { ...maintenanceHeaders, Location: '/maintenance' } })
}
