export type OperatorPost = {
  id: string; kind: 'update' | 'notice'; title: string; body: string; state: 'draft' | 'published' | 'hidden'
  published_at: string | null; updated_at: string; created_at: string
}
export type Inquiry = {
  id: string; title: string; body: string; created_at: string; read_at: string | null; read_by: string | null
  sender: { email: string; nickname: string; communities: { id: string; name: string; role: string }[] }
}
export const roleLabels: Record<string, string> = { admin: '관리자', sub_admin: '부관리자', shepherd: '목자', member: '일반 구성원' }
export function validContactText(title: unknown, body: unknown, limit: number) {
  return typeof title === 'string' && typeof body === 'string' &&
    [...title.trim()].length >= 1 && [...title.trim()].length <= 100 &&
    [...body.trim()].length >= 1 && [...body.trim()].length <= limit
}
export function contactDate(value: string) {
  return new Date(value).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })
}
