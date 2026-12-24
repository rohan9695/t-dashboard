// app/copier/page.tsx
// The trade copier tab. Behind the COPIER_ENABLED flag (lib/copier/flag.ts):
// with it off this route 404s as though it did not exist.
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { WebAuthnGate } from '@/components/WebAuthnGate'
import { CopierTab } from '@/components/copier/CopierTab'
import { copierEnabled, COPIER_COOKIE } from '@/lib/copier/flag'

export const metadata = { title: 'Copier · Trader Dashboard' }
export const dynamic = 'force-dynamic'

export default async function CopierPage() {
  const cookieStore = await cookies()
  if (!copierEnabled(cookieStore.get(COPIER_COOKIE)?.value)) notFound()

  return (
    <WebAuthnGate>
      <CopierTab />
    </WebAuthnGate>
  )
}
