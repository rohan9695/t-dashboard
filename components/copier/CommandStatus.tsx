'use client'
// components/copier/CommandStatus.tsx
// The last few commands sent from this page and what became of them. A command
// nobody answered within 10 s reads "not applied" — never "done".

import { shownStatus, type CommandKind, type ShownStatus } from '@/lib/copier/logic'
import type { CommandRow } from '@/lib/copier/store'
import { accountLabel } from './labels'

export interface SentCommand { id: string; kind: CommandKind; account?: string; groupId?: string; created_at: string }

const TONE: Record<ShownStatus, string> = {
  pending: 'text-zinc-400',
  applied: 'text-emerald-400',
  rejected: 'text-red-400',
  'not applied': 'text-amber-400',
  expired: 'text-amber-400',
}

const LABEL: Record<ShownStatus, string> = {
  pending: 'pending…',
  applied: 'applied ✓',
  rejected: 'rejected',
  'not applied': "not applied — copier didn't answer",
  expired: 'expired',
}

export function CommandStatus({ sent, commands, nowMs }: { sent: SentCommand[]; commands: CommandRow[]; nowMs: number }) {
  if (sent.length === 0) return null
  return (
    <ul className="rounded-xl bg-zinc-900 border border-zinc-800 divide-y divide-zinc-800/60">
      {sent.map((s) => {
        const row = commands.find((c) => c.id === s.id)
        const status = shownStatus({ status: row?.status ?? 'pending', created_at: row?.created_at ?? s.created_at }, nowMs)
        return (
          <li key={s.id} data-testid={`cmd-${s.id}`} className="flex items-center gap-2 px-3 py-2 text-xs">
            <span className="text-zinc-200">{s.kind}{s.account ? ` ${accountLabel(s.account)}` : ''}</span>
            <span className={`ml-auto ${TONE[status]}`}>
              {LABEL[status]}{status === 'rejected' && row?.reason ? `: ${row.reason}` : ''}
            </span>
          </li>
        )
      })}
    </ul>
  )
}
