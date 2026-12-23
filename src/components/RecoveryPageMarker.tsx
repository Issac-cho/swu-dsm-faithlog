'use client'

import { useEffect } from 'react'
import { pageRecoveryRendered } from '@/lib/client-errors'

// A committed normal page branch, not proof that every nested read/write succeeded.
export default function RecoveryPageMarker() {
  useEffect(() => { pageRecoveryRendered() }, [])
  return null
}
