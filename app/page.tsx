// app/page.tsx
import Link from 'next/link'
import { cookies } from 'next/headers'
import { createServiceClient } from '@/lib/supabase/server'
import { type AccountRow } from '@/lib/trading-logic'
import { verifyJWT } from '@/lib/jwt'
import { AUTH_JWT_SECRET } from '@/lib/auth-secret'
import { RealtimeProvider } from '@/components/RealtimeProvider'
import { SummaryBar } from '@/components/SummaryBar'
import { AccountsGrid } from '@/components/AccountsGrid'
import { ToastProvider } from '@/components/ToastProvider'
import { VisibilityProvider } from '@/components/VisibilityProvider'
import { HeartbeatMonitor } from '@/components/HeartbeatMonitor'
import { SyncBanner } from '@/components/SyncBanner'
import { CopierBanner } from '@/components/CopierBanner'
import { WebAuthnGate } from '@/components/WebAuthnGate'
import { copierEnabled, COPIER_COOKIE } from '@/lib/copier/flag'

export const revalidate = 0

async function hasValidSession(): Promise<boolean> {
  if (!AUTH_JWT_SECRET) return false
  const cookieStore = await cookies()
  const token = cookieStore.get('td_session')?.value
  if (!token) return false
  return (await verifyJWT(token, AUTH_JWT_SECRET)) !== null
}

// Budget for the server-side read. Supabase being SLOW used to be worse than
// Supabase being DOWN: an unbounded await meant the page blocked until it
// answered. Past the budget we render with nothing and let the client hydrate
// from its local cache and then from the network, so a degraded database costs
// a couple of seconds rather than the whole page.
const INITIAL_FETCH_TIMEOUT_MS = 2_000

async function getInitialAccounts(): Promise<AccountRow[]> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), INITIAL_FETCH_TIMEOUT_MS)
  try {
    const supabase = createServiceClient()
    const { data } = await supabase
      .from('accounts')
      .select('*')
      .order('account_id')
      .abortSignal(controller.signal)
    return (data ?? []) as AccountRow[]
  } catch {
    // Timed out or unreachable — the client takes over from cache.
    return []
  } finally {
    clearTimeout(timer)
  }
}

export default async function DashboardPage() {
  // Never embed real account data in the page for an unauthenticated request —
  // the gate below is a client-side overlay, so the initial HTML/RSC payload
  // must not contain anything sensitive until the session cookie proves who's
  // asking. Once authenticated, RealtimeProvider's own client-side fetch picks
  // up the real data immediately after unlock.
  const authed = await hasValidSession()
  const initialAccounts = authed ? await getInitialAccounts() : []
  // Copier tab entry. Renders nothing while the copier flag is off, so the
  // live page is unchanged until the copier is switched on.
  const copierOn = copierEnabled((await cookies()).get(COPIER_COOKIE)?.value)

  return (
    <WebAuthnGate>
      <RealtimeProvider initialAccounts={initialAccounts}>
        <ToastProvider>
          <VisibilityProvider>
            <div className="min-h-screen flex flex-col header-safe">
              <SyncBanner />

              <HeartbeatMonitor />

              <CopierBanner />

              <main className="flex-1 px-3 py-4 space-y-4 max-w-5xl mx-auto w-full">
                <SummaryBar />

                <section>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-xs font-semibold uppercase tracking-widest text-zinc-600">
                      All Accounts
                    </h2>
                    {/* Flag off: renders nothing, so the row is exactly as before. */}
                    {copierOn && (
                      <Link
                        href="/copier"
                        prefetch={false}
                        className="ml-auto mr-2 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-400 text-[11px] font-medium active:bg-zinc-700 transition-colors min-h-[36px]"
                      >
                        Copier →
                      </Link>
                    )}
                    <Link
                      href="/summary"
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-400 text-[11px] font-medium active:bg-zinc-700 transition-colors min-h-[36px]"
                    >
                      Daily summary →
                    </Link>
                  </div>
                  <AccountsGrid />
                </section>
              </main>

              <footer className="text-center text-[10px] text-zinc-700 pt-4 border-t border-zinc-800/40 footer-safe">
                Trader Dashboard · Live from NinjaTrader
              </footer>
            </div>
          </VisibilityProvider>
        </ToastProvider>
      </RealtimeProvider>
    </WebAuthnGate>
  )
}
