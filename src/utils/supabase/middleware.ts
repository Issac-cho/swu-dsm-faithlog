import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { readAuthUser } from '@/lib/auth-server'

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })
  if (request.nextUrl.pathname === '/api/cron/notifications' || request.nextUrl.pathname === '/api/cron/errors' || request.nextUrl.pathname === '/api/cron/error-alerts' || request.nextUrl.pathname === '/api/errors' || request.nextUrl.pathname === '/sw.js') return supabaseResponse

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // This will refresh session if expired
  // Log refresh failures here, but let the page read surface its recoverable error UI.
  // Throwing in middleware bypasses the App Router error boundaries.
  try { await readAuthUser(supabase, 'middleware.auth') } catch { /* The server read has already logged its reference. */ }

  return supabaseResponse
}
