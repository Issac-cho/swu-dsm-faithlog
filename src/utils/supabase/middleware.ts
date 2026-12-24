import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { readAuthUser } from '@/lib/auth-server'
import { maintenanceConfig, maintenanceHeaders, maintenanceMessage } from '@/lib/maintenance'
import { maintenanceAccess } from '@/lib/maintenance-server'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })
  const path = request.nextUrl.pathname
  if (process.env.NODE_ENV === 'development' && path === '/christmas-preview') return supabaseResponse
  const mode = maintenanceConfig().mode
  if (path === '/maintenance') return NextResponse.next({ status: 503, headers: maintenanceHeaders })
  if (path === '/api/maintenance' || path === '/api/maintenance/logout' || path === '/sw.js' || path === '/manifest.webmanifest') return supabaseResponse
  if (path === '/maintenance/login') {
    return mode === 'verify' ? supabaseResponse : NextResponse.redirect(new URL('/maintenance', request.url), 303)
  }
  // Cron routes keep their own authorization and return an explicit skip before any job work.
  if (path.startsWith('/api/cron/')) return supabaseResponse
  // This read-only endpoint has its own bearer authentication; never refresh a user session here.
  if (path === '/api/operator/error-logs') return supabaseResponse

  const denied = () => path.startsWith('/api/')
    ? NextResponse.json({ error: maintenanceMessage, code: 'APP_MAINTENANCE' }, { status: 503, headers: maintenanceHeaders })
    : NextResponse.redirect(new URL('/maintenance', request.url), 303)
  // Do not initialize Auth with old cookies while the backend is being upgraded.
  if (mode === 'locked') return denied()

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet, headers) {
          const previousCookies = supabaseResponse.cookies.getAll()
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          previousCookies.forEach(cookie => supabaseResponse.cookies.set(cookie))
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
          // SSR 0.12 supplies cache protection alongside refreshed session cookies.
          supabaseResponse.headers.set('Cache-Control', headers?.['Cache-Control'] || 'private, no-store')
          supabaseResponse.headers.set('Expires', headers?.Expires || '0')
          supabaseResponse.headers.set('Pragma', headers?.Pragma || 'no-cache')
        },
      },
    }
  )

  const access = await maintenanceAccess(supabase)
  if (!access.allowed) {
    const response = denied()
    supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie))
    return response
  }

  // This will refresh session if expired
  // Log refresh failures here, but let the page read surface its recoverable error UI.
  // Throwing in middleware bypasses the App Router error boundaries.
  try { await readAuthUser(supabase, 'middleware.auth') } catch { /* The server read has already logged its reference. */ }

  return supabaseResponse
}
