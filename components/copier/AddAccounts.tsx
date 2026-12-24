'use client'
// components/copier/AddAccounts.tsx
// "+ Add accounts": a searchable checklist of every live account, with prefix
// chips and "select all shown", so adding 40 followers is a few taps. An
// account already following another enabled group is labelled but stays
// selectable — following several groups is allowed (it still gets one copy).

import { useMemo, useState } from 'react'
import { groupOf, PINNED_ACCOUNT } from '@/lib/account-groups'
import { groupsFollowing, isRealMoney, sameAccount, type CopierConfig, type Group } from '@/lib/copier/logic'
import { accountLabel } from './labels'

const CHIPS = ['ALL', 'PA', 'APEX', 'LUCID'] as const
type Chip = (typeof CHIPS)[number]

export function AddAccounts({ accounts, group, config, onAdd, onClose }: {
  accounts: string[]
  group: Group
  config: CopierConfig
  onAdd: (ids: string[]) => void
  onClose: () => void
}) {
  const [search, setSearch] = useState('')
  const [chip, setChip] = useState<Chip>('ALL')
  const [picked, setPicked] = useState<Set<string>>(new Set())

  const candidates = useMemo(() => accounts.filter((a) =>
    !sameAccount(a, group.leader) && !group.followers.some((f) => sameAccount(f.account, a))), [accounts, group])

  const shown = candidates.filter((a) =>
    (chip === 'ALL' || groupOf(a).key === chip) && a.toUpperCase().includes(search.trim().toUpperCase()))

  const toggle = (a: string) => setPicked((p) => {
    const n = new Set(p)
    if (n.has(a)) n.delete(a)
    else n.add(a)
    return n
  })

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60" role="dialog" aria-modal="true">
      <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-t-2xl bg-zinc-900 border-t border-zinc-700">
        <div className="p-4 space-y-3 border-b border-zinc-800">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100">Add followers</h3>
            <button onClick={onClose} className="text-xs text-zinc-400 min-h-[36px] px-2">Close</button>
          </div>
          <input
            data-testid="add-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search accounts"
            className="w-full rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500"
          />
          <div className="flex gap-1.5">
            {CHIPS.map((c) => (
              <button
                key={c}
                data-testid={`add-chip-${c}`}
                onClick={() => setChip(c)}
                className={`px-2.5 min-h-[32px] rounded-full text-[11px] font-medium ${chip === c ? 'bg-zinc-200 text-zinc-900' : 'bg-zinc-800 text-zinc-400'}`}
              >
                {c === 'ALL' ? 'All' : c}
              </button>
            ))}
            <button
              data-testid="add-select-all"
              onClick={() => setPicked((p) => new Set([...p, ...shown]))}
              className="ml-auto px-2.5 min-h-[32px] rounded-full text-[11px] font-medium bg-zinc-800 text-zinc-300"
            >
              Select all shown
            </button>
          </div>
        </div>

        <ul className="flex-1 overflow-y-auto divide-y divide-zinc-800/60">
          {shown.length === 0 && <li className="p-4 text-xs text-zinc-500">No accounts to add.</li>}
          {shown.map((a) => {
            const others = groupsFollowing(config, a).filter((g) => g.id !== group.id)
            return (
              <li key={a} data-testid={`add-row-${a}`}>
                <label className="flex items-center gap-3 px-4 min-h-[44px]">
                  <input data-testid={`add-item-${a}`} type="checkbox" checked={picked.has(a)} onChange={() => toggle(a)} className="h-4 w-4" />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-zinc-100">
                      {accountLabel(a)}
                      {isRealMoney(a, PINNED_ACCOUNT) && <span className="ml-2 whitespace-nowrap text-[10px] font-bold text-red-400">REAL MONEY</span>}
                    </span>
                    <span className="block text-[10px] text-zinc-500 truncate">
                      {a}{others.length > 0 && ` · also in ${others.map((g) => g.name || g.id).join(', ')}`}
                    </span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>

        <div className="p-4 border-t border-zinc-800">
          <button
            data-testid="add-confirm"
            disabled={picked.size === 0}
            onClick={() => onAdd([...picked])}
            className="w-full min-h-[44px] rounded-lg bg-emerald-600 text-white text-sm font-semibold disabled:opacity-40"
          >
            Add {picked.size}
          </button>
        </div>
      </div>
    </div>
  )
}
