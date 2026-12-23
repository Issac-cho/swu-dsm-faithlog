import { handleErrorLogRead } from '@/lib/error-log-reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = handleErrorLogRead
