import { contactPosts } from './actions'
import ContactBoard from './ContactBoard'

export default async function ContactPage() {
  const result = await contactPosts(0)
  return <ContactBoard initial={result.data || []} initialError={result.error || ''} initialAuthRequired={'code' in result && result.code === 'authentication'} />
}
