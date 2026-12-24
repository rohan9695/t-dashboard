'use client'
// components/copier/AlertsList.tsx
// Every copier alert is saved, and stays here until read (spec §7.7): a push
// that never reached the phone is still not a lost alert. Urgent ones first.

import type { AlertRow } from '@/lib/copier/store'
import { accountLabel } from './labels'

function ago(iso: string, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
}

export function AlertsList({ alerts, nowMs, onRead }: { alerts: AlertRow[]; nowMs: number; onRead: (ids: number[]) => void }) {
  if (alerts.length === 0) return null
  // Stable: urgent first, otherwise keep the server's newest-first order.
  const sorted = [...alerts].sort((a, b) => Number(b.urgent) - Number(a.urgent))
  return (
    <section className="rounded-xl bg-zinc-900 border border-amber-800/60 p-3 space-y-2">
      <div className="flex items-center justify-between">
        <h2 data-testid="alerts-heading" className="text-xs font-semibold uppercase tracking-widest text-amber-300">
          Unread alerts ({alerts.length})
        </h2>
        <button data-testid="alerts-read-all" onClick={() => onRead([])} className="px-2 min-h-[32px] text-[11px] text-zinc-400">
          Mark all read
        </button>
      </div>
      <ul className="space-y-1.5">
        {sorted.map((a) => (
          <li
            key={a.id}
            data-testid={`alert-item-${a.id}`}
            className={`flex items-start gap-2 rounded-lg p-2 text-xs ${a.urgent ? 'bg-red-950/70 border border-red-800 text-red-100' : 'bg-zinc-800/60 text-zinc-200'}`}
          >
            <div className="flex-1 min-w-0">
              <p>{a.message}</p>
              <p className="text-[10px] opacity-70">
                {a.account_id ? `${accountLabel(a.account_id)} · ` : ''}{ago(a.created_at, nowMs)}
              </p>
            </div>
            <button data-testid={`alert-read-${a.id}`} onClick={() => onRead([a.id])} className="px-2 min-h-[32px] text-[11px] opacity-80">
              Mark read
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
