import { isSignedOutError } from '@/lib/action-errors'
import { createClient } from '@/utils/supabase/server'
import { validUuid } from '@/lib/notification-items'

const headers = { 'Cache-Control': 'private, no-store' }
const failure = () => Response.json({ error: '공지 읽음 상태를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.' }, { status: 503, headers })

export async function GET() {
  try {
    const db = await createClient()
    const { data: { user }, error: authError } = await db.auth.getUser()
    if (authError && !isSignedOutError(authError)) return failure()
    if (!user) return new Response(null, { status: 401, headers })
    const { data, error } = await db.rpc('operator_post_unread_status')
    // Polling failures are surfaced locally rather than creating a fresh operator error alert every minute.
    if (error) return failure()
    return Response.json(data, { headers })
  } catch { return failure() }
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return new Response(null, { status: 403, headers })
  try {
    const raw = await request.text()
    if (raw.length > 200) return new Response(null, { status: 413, headers })
    let body
    try { body = JSON.parse(raw) } catch { return new Response(null, { status: 400, headers }) }
    if (!body || Object.keys(body).length !== 1 || !validUuid(body.postId)) return new Response(null, { status: 400, headers })
    const db = await createClient()
    const { data: { user }, error: authError } = await db.auth.getUser()
    if (authError && !isSignedOutError(authError)) return failure()
    if (!user) return new Response(null, { status: 401, headers })
    const { data, error } = await db.rpc('mark_operator_post_read', { p_post: body.postId })
    if (error?.code === 'P0001' && error.message === '현재 볼 수 없는 공지입니다.') return Response.json({ error: '현재 볼 수 없는 공지입니다.' }, { status: 404, headers })
    if (error) return failure()
    return Response.json(data, { headers })
  } catch { return failure() }
}
