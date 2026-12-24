'use client'
// components/copier/GroupPanel.tsx
// One copy group: leader, mode, on/off, and its followers (size, max, status,
// remove). Every change is one whole-config save.

import { useEffect, useState } from 'react'
import { PINNED_ACCOUNT } from '@/lib/account-groups'
import { isRealMoney, LIMITS, sameAccount, type CopierConfig, type Group, type Member, type Mode } from '@/lib/copier/logic'
import type { CopierStateRow } from '@/lib/copier/store'
import { accountLabel } from './labels'
import type { ConfirmRequest } from './ConfirmSheet'

const MODES: Mode[] = ['off', 'shadow', 'live']

export function followerStatus(s: CopierStateRow | undefined): { text: string; tone: string } {
  if (!s) return { text: 'no data', tone: 'text-zinc-500' }
  if ((s.expected_pos ?? 0) !== (s.actual_pos ?? 0)) return { text: 'MISMATCH', tone: 'text-red-400 font-semibold' }
  return { text: 'synced', tone: 'text-emerald-400' }
}

export function GroupPanel({ group, config, accounts, state, onSave, onConfirm, onAddAccounts }: {
  group: Group
  config: CopierConfig
  accounts: string[]
  state: CopierStateRow[]
  onSave: (next: CopierConfig) => void
  onConfirm: (req: ConfirmRequest) => void
  onAddAccounts: () => void
}) {
  const update = (patch: Partial<Group>) =>
    onSave({ ...config, groups: config.groups.map((g) => (g.id === group.id ? { ...g, ...patch } : g)) })
  const updateFollower = (account: string, patch: Partial<Member>) =>
    update({ followers: group.followers.map((f) => (f.account === account ? { ...f, ...patch } : f)) })

  const stateOf = (a: string) => state.find((s) => sameAccount(s.account_id, a))

  const remove = (f: Member) => {
    const held = stateOf(f.account)?.actual_pos ?? 0
    onConfirm({
      title: `Remove ${accountLabel(f.account)} from this group?`,
      lines: held !== 0
        ? [`${f.account} holds ${Math.abs(held)}. Removing it stops copying — its position stays open.`]
        : [`${f.account} will stop copying ${accountLabel(group.leader)}.`],
      okLabel: 'Remove',
      danger: held !== 0,
      onOk: () => update({ followers: group.followers.filter((x) => x.account !== f.account) }),
    })
  }

  return (
    <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-3 space-y-3">
      <div className="flex items-center gap-2">
        <span className="text-[11px] uppercase tracking-wider text-zinc-500">Leader</span>
        <select
          data-testid="leader-select"
          value={group.leader}
          onChange={(e) => update({ leader: e.target.value })}
          className="flex-1 min-h-[36px] rounded-lg bg-zinc-800 px-2 text-sm text-zinc-100"
        >
          {!accounts.some((a) => sameAccount(a, group.leader)) && <option value={group.leader}>{group.leader} (offline)</option>}
          {accounts.map((a) => <option key={a} value={a}>{accountLabel(a)} · {a}</option>)}
        </select>
      </div>

      <div className="flex items-center gap-2">
        <div className="flex rounded-lg bg-zinc-800 p-0.5">
          {MODES.map((mode) => (
            <button
              key={mode}
              data-testid={`mode-${mode}`}
              onClick={() => mode !== group.mode && update({ mode })}
              className={`px-3 min-h-[32px] rounded-md text-xs font-medium ${group.mode === mode ? 'bg-zinc-200 text-zinc-900' : 'text-zinc-400'}`}
            >
              {mode}
            </button>
          ))}
        </div>
        <button
          data-testid="group-enabled"
          role="switch"
          aria-checked={group.enabled}
          onClick={() => update({ enabled: !group.enabled })}
          className={`ml-auto px-3 min-h-[32px] rounded-lg text-xs font-semibold ${group.enabled ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-400'}`}
        >
          {group.enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">Followers ({group.followers.length})</h3>
        <button
          data-testid="add-accounts"
          onClick={onAddAccounts}
          className="px-2.5 min-h-[36px] rounded-lg bg-zinc-800 text-zinc-300 text-[11px] font-medium"
        >
          + Add accounts
        </button>
      </div>

      <ul className="divide-y divide-zinc-800/60">
        {group.followers.map((f) => (
          <FollowerRow
            key={f.account}
            f={f}
            status={followerStatus(stateOf(f.account))}
            onMultiplier={(n) => updateFollower(f.account, { multiplier: n })}
            onMaxQty={(n) => updateFollower(f.account, { maxQty: n })}
            onRemove={() => remove(f)}
          />
        ))}
        {group.followers.length === 0 && <li className="py-3 text-xs text-zinc-500">No followers yet.</li>}
      </ul>
    </section>
  )
}

function FollowerRow({ f, status, onMultiplier, onMaxQty, onRemove }: {
  f: Member
  status: { text: string; tone: string }
  onMultiplier: (n: number) => void
  onMaxQty: (n: number) => void
  onRemove: () => void
}) {
  const [max, setMax] = useState(String(f.maxQty))
  useEffect(() => setMax(String(f.maxQty)), [f.maxQty])
  const commitMax = () => {
    const n = Number(max)
    if (max.trim() !== '' && n !== f.maxQty) onMaxQty(n)
    else setMax(String(f.maxQty))
  }

  return (
    <li data-testid={`follower-row-${f.account}`} className="flex items-center gap-2 py-2">
      <div className="flex-1 min-w-0">
        <div className="text-sm text-zinc-100">
          {accountLabel(f.account)}
          {isRealMoney(f.account, PINNED_ACCOUNT) && (
            <span data-testid={`real-money-${f.account}`} className="ml-2 text-[10px] font-bold text-red-400">REAL MONEY</span>
          )}
        </div>
        <div className={`text-[10px] ${status.tone}`}>{status.text}</div>
      </div>
      <select
        data-testid={`mult-${f.account}`}
        aria-label="Size multiplier"
        value={f.multiplier}
        onChange={(e) => onMultiplier(Number(e.target.value))}
        className="min-h-[36px] rounded-lg bg-zinc-800 px-1.5 text-xs text-zinc-100"
      >
        {Array.from({ length: LIMITS.maxMultiplier }, (_, i) => i + 1).map((n) => <option key={n} value={n}>×{n}</option>)}
      </select>
      <label className="flex items-center gap-1 text-[10px] text-zinc-500">
        max
        <input
          data-testid={`max-${f.account}`}
          type="number"
          inputMode="numeric"
          min={LIMITS.minMaxQty}
          max={LIMITS.maxMaxQty}
          value={max}
          onChange={(e) => setMax(e.target.value)}
          onBlur={commitMax}
          onKeyDown={(e) => { if (e.key === 'Enter') commitMax() }}
          className="w-12 min-h-[36px] rounded-lg bg-zinc-800 px-1.5 text-xs text-zinc-100"
        />
      </label>
      <button
        data-testid={`remove-${f.account}`}
        aria-label={`Remove ${f.account}`}
        onClick={onRemove}
        className="w-9 min-h-[36px] rounded-lg bg-zinc-800 text-zinc-400 text-sm"
      >
        ×
      </button>
    </li>
  )
}
