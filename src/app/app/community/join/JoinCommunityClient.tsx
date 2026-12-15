'use client'

import { callAction } from '@/lib/client-action'

import { closureTime } from '@/lib/community-closure'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { searchCommunities, joinCommunityAction } from './actions'
import Link from 'next/link'

export default function JoinCommunityClient() {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ id: string, name: string, closing?: boolean, due_at?: string | null }[]>([])
  const [selectedCommunity, setSelectedCommunity] = useState<{ id: string, name: string, closing?: boolean, due_at?: string | null } | null>(null)
  const [password, setPassword] = useState('')
  const [isSearching, setIsSearching] = useState(false)
  const [isJoining, setIsJoining] = useState(false)
  const [error, setError] = useState('')

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query) return
    setIsSearching(true)
    setError('')
    const res = await callAction('searchCommunities', () => searchCommunities(query))
    if (res.error) { setError(res.error); setIsSearching(false); return }
    setResults(res.data || [])
    setIsSearching(false)
    setSelectedCommunity(null)
  }

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedCommunity || selectedCommunity.closing || isJoining) return
    setIsJoining(true)
    setError('')
    const res = await callAction('joinCommunityAction', () => joinCommunityAction(selectedCommunity.id, password))
    if (res.error) {
      setError(res.error)
      setIsJoining(false)
    } else {
      router.push('/app/dashboard')
    }
  }

  return (
    <div className="p-4 md:p-6 max-w-2xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold">공동체 가입</h1>
        <p className="text-muted-foreground">가입할 공동체를 검색하여 선택해주세요.</p>
        
        <form onSubmit={handleSearch} className="flex gap-2 mt-6">
          <Input 
            value={query} 
            onChange={(e) => setQuery(e.target.value)} 
            placeholder="공동체 이름 검색" 
            required 
          />
          <Button type="submit" disabled={isSearching}>
            {isSearching ? '검색 중...' : '검색'}
          </Button>
        </form>

        <div className="grid gap-4 mt-6">
          {results.map((community) => (
            <Card key={community.id} className={selectedCommunity?.id === community.id ? 'border-primary' : ''}>
              <CardHeader className="cursor-pointer" onClick={() => { if (!community.closing) setSelectedCommunity(community) }}>
                <CardTitle>{community.name}</CardTitle>
                <CardDescription>{community.closing ? `폐쇄 예정 · ${closureTime(community.due_at || null)} (한국 시간) · 가입할 수 없습니다` : '이 공동체에 가입하려면 클릭하세요.'}</CardDescription>
              </CardHeader>
              {selectedCommunity?.id === community.id && (
                <CardContent>
                  <form onSubmit={handleJoin} aria-busy={isJoining} className="flex flex-col gap-2">
                    <Input 
                      type="password" 
                      placeholder="가입 비밀번호 (설정된 경우)" 
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    {error && <p className="text-sm text-destructive">{error}</p>}
                    <Button type="submit" disabled={isJoining}>{isJoining ? '가입 중…' : '가입 요청하기'}</Button>
                  </form>
                </CardContent>
              )}
            </Card>
          ))}
          {error && !selectedCommunity && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {results.length === 0 && query && !isSearching && !error && (
            <p className="text-sm text-muted-foreground">검색 결과가 없습니다.</p>
          )}
        </div>
      </div>

      <div className="pt-6 border-t text-center">
        <p className="text-sm text-muted-foreground">
          새로운 공동체를 만드시겠어요?{' '}
          <Link href="/app/community/create" className="text-primary underline underline-offset-4">
            공동체 개설하기
          </Link>
        </p>
      </div>
    </div>
  )
}
