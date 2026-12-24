'use client'
// components/copier/Controls.tsx
// The top-of-tab safety buttons: the pinned real-money flatten, Flatten all,
// Flatten all PA, and Stop copying all. Every flatten asks first and lists
// exactly what it will close; stopping (disarming) never asks — turning risk
// OFF must always be one tap.

import { groupOf, PINNED_ACCOUNT } from '@/lib/account-groups'
import { flattenTargets, isRealMoney, type CopierConfig, type CommandKind } from '@/lib/copier/logic'
import type { Heartbeat } from '@/lib/copier/store'
import type { ConfirmRequest } from './ConfirmSheet'
import { accountLabel } from './labels'

export const ONLINE_WITHIN_MS = 2 * 60_000

type Send = (cmd: { kind: CommandKind; groupId?: string; account?: string }) => void

const isPA = (id: string) => groupOf(id).key === 'PA'

export function flattenOneRequest(account: string, send: Send): ConfirmRequest {
  return {
    title: `Flatten ${accountLabel(account)}?`,
    lines: [`Close ${account}'s position and cancel its orders? This also disarms it.`],
    okLabel: 'Flatten',
    danger: true,
    onOk: () => send({ kind: 'Flatten', account }),
  }
}

export function onlineText(hb: Heartbeat | null, nowMs: number): string {
  if (!hb?.seen_at) return 'Copier never connected'
  const age = nowMs - Date.parse(hb.seen_at)
  if (age < ONLINE_WITHIN_MS) return 'Copier online'
  const mins = Math.round(age / 60_000)
  return `Copier offline — last seen ${mins < 60 ? `${mins} min` : `${Math.round(mins / 60)} h`} ago`
}

export function Controls({ config, accounts, heartbeat, nowMs, onConfirm, onSend }: {
  config: CopierConfig
  accounts: string[]
  heartbeat: Heartbeat | null
  nowMs: number
  onConfirm: (req: ConfirmRequest) => void
  onSend: Send
}) {
  const real = accounts.filter((a) => isRealMoney(a, PINNED_ACCOUNT))
  const online = onlineText(heartbeat, nowMs)

  const flattenMany = (kind: 'FlattenAll' | 'FlattenPA') => {
    const { close, skipped } = flattenTargets(kind, config, accounts, isPA)
    const what = kind === 'FlattenPA' ? 'PA accounts' : 'accounts'
    onConfirm({
      title: kind === 'FlattenPA' ? 'Flatten all PA accounts?' : 'Flatten all?',
      lines: [
        close.length ? `Close these ${close.length} ${what} (as of now):` : `No ${what} to close right now.`,
        ...close,
        ...(skipped.length ? [`Skipping: ${skipped.join(', ')}`] : []),
        ...(kind === 'FlattenAll' ? ['This also stops copying on every account.'] : []),
      ],
      okLabel: 'Flatten',
      danger: true,
      onOk: () => onSend({ kind }),
    })
  }

  return (
    <section className="space-y-2">
      <p data-testid="copier-online" className={`text-[11px] ${online === 'Copier online' ? 'text-emerald-400' : 'text-amber-400'}`}>
        {online}
      </p>
      {real.map((a, i) => (
        <button
          key={a}
          data-testid={i === 0 ? 'flatten-real' : `flatten-real-${a}`}
          onClick={() => onConfirm(flattenOneRequest(a, onSend))}
          className="w-full min-h-[44px] rounded-lg bg-red-700 text-white text-sm font-bold active:bg-red-800"
        >
          Flatten {accountLabel(a)} (REAL MONEY)
        </button>
      ))}
      <div className="grid grid-cols-3 gap-2">
        <button
          data-testid="flatten-all"
          onClick={() => flattenMany('FlattenAll')}
          className="min-h-[44px] rounded-lg bg-red-950 border border-red-800 text-red-200 text-xs font-semibold active:bg-red-900"
        >
          Flatten all
        </button>
        <button
          data-testid="flatten-pa"
          onClick={() => flattenMany('FlattenPA')}
          className="min-h-[44px] rounded-lg bg-red-950 border border-red-800 text-red-200 text-xs font-semibold active:bg-red-900"
        >
          Flatten all PA
        </button>
        <button
          data-testid="disarm-all"
          onClick={() => onSend({ kind: 'DisarmAll' })}
          className="min-h-[44px] rounded-lg bg-zinc-800 border border-zinc-600 text-zinc-100 text-xs font-semibold active:bg-zinc-700"
        >
          Stop copying all
        </button>
      </div>
    </section>
  )
}
