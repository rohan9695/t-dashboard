'use client'
// components/copier/GroupPanel.tsx
// One copy group: leader, mode, on/off, and its followers (size, max, status,
// remove). Every change is one whole-config save.

import { useEffect, useState } from 'react'
import { PINNED_ACCOUNT } from '@/lib/account-groups'
import { isRealMoney, LIMITS, sameAccount, type CommandKind, type CopierConfig, type Group, type Member, type Mode } from '@/lib/copier/logic'
import type { CopierStateRow } from '@/lib/copier/store'
import { accountLabel } from './labels'
import type { ConfirmRequest } from './ConfirmSheet'
import { flattenOneRequest } from './Controls'

type Send = (cmd: { kind: CommandKind; groupId?: string; account?: string }) => void

const REAL_MONEY_LINES = ['This is a REAL MONEY account. Arm it anyway?']

/**
 * Arming starts copying, so it asks; when real money is involved it asks a
 * second time (user decision 2026-12-24). Disarming never asks.
 */
export function armRequest(title: string, lines: string[], realMoney: string[], onArm: () => void, onConfirm: (r: ConfirmRequest) => void): ConfirmRequest {
  return {
    title,
    lines,
    okLabel: 'Arm',
    onOk: () => {
      if (realMoney.length === 0) return onArm()
      onConfirm({
        title: `REAL MONEY: ${realMoney.map(accountLabel).join(', ')}`,
        lines: REAL_MONEY_LINES,
        okLabel: 'Yes, arm it',
        danger: true,
        onOk: onArm,
      })
    },
  }
}

const MODES: Mode[] = ['off', 'shadow', 'live']

export function followerStatus(s: CopierStateRow | undefined): { text: string; tone: string } {
  if (!s) return { text: 'no data', tone: 'text-zinc-500' }
  if ((s.expected_pos ?? 0) !== (s.actual_pos ?? 0)) return { text: 'MISMATCH', tone: 'text-red-400 font-semibold' }
  return { text: 'synced', tone: 'text-emerald-400' }
}

export function GroupPanel({ group, config, accounts, state, onSave, onConfirm, onAddAccounts, onSend }: {
  group: Group
  config: CopierConfig
  accounts: string[]
  state: CopierStateRow[]
  onSave: (next: CopierConfig) => void
  onConfirm: (req: ConfirmRequest) => void
  onAddAccounts: () => void
  onSend: Send
}) {
  const update = (patch: Partial<Group>) =>
    onSave({ ...config, groups: config.groups.map((g) => (g.id === group.id ? { ...g, ...patch } : g)) })
  const updateFollower = (account: string, patch: Partial<Member>) =>
    update({ followers: group.followers.map((f) => (f.account === account ? { ...f, ...patch } : f)) })

  const stateOf = (a: string) => state.find((s) => sameAccount(s.account_id, a))
  const skipped = (a: string) => config.skipFlattenAll.some((x) => sameAccount(x, a))
  const setSkip = (a: string, on: boolean) => onSave({
    ...config,
    skipFlattenAll: on ? [...config.skipFlattenAll, a] : config.skipFlattenAll.filter((x) => !sameAccount(x, a)),
  })

  const armGroup = () => {
    const real = [group.leader, ...group.followers.map((f) => f.account)].filter((a) => isRealMoney(a, PINNED_ACCOUNT))
    onConfirm(armRequest(
      `Arm ${group.name || group.id}?`,
      [`Its ${group.followers.length} followers will copy ${accountLabel(group.leader)}'s next trades.`],
      real,
      () => onSend({ kind: 'ArmGroup', groupId: group.id }),
      onConfirm,
    ))
  }

  const toggleArm = (f: Member) => {
    if (stateOf(f.account)?.armed) return onSend({ kind: 'DisarmFollower', groupId: group.id, account: f.account })
    onConfirm(armRequest(
      `Arm ${accountLabel(f.account)}?`,
      [`It will copy ${accountLabel(group.leader)}'s next trades.`],
      isRealMoney(f.account, PINNED_ACCOUNT) ? [f.account] : [],
      () => onSend({ kind: 'ArmFollower', groupId: group.id, account: f.account }),
      onConfirm,
    ))
  }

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
          className="flex-1 min-h-[32px] rounded-lg bg-zinc-800 px-2 text-xs text-zinc-100"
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
              className={`px-3 min-h-[28px] rounded-md text-[11px] font-medium ${group.mode === mode ? 'bg-zinc-200 text-zinc-900' : 'text-zinc-400'}`}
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
          className={`ml-auto px-3 min-h-[28px] rounded-lg text-[11px] font-semibold ${group.enabled ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-400'}`}
        >
          {group.enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          data-testid="arm-group"
          onClick={armGroup}
          className="min-h-[32px] rounded-lg bg-emerald-950 border border-emerald-800 text-emerald-200 text-[11px] font-semibold"
        >
          Arm group
        </button>
        <button
          data-testid="disarm-group"
          onClick={() => onSend({ kind: 'DisarmGroup', groupId: group.id })}
          className="min-h-[32px] rounded-lg bg-zinc-800 border border-zinc-600 text-zinc-100 text-[11px] font-semibold"
        >
          Disarm group
        </button>
      </div>

      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-widest text-zinc-500">Followers ({group.followers.length})</h3>
        <button
          data-testid="add-accounts"
          onClick={onAddAccounts}
          className="px-2.5 min-h-[30px] rounded-lg bg-zinc-800 text-zinc-300 text-[11px] font-medium"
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
            armed={stateOf(f.account)?.armed === true}
            skip={skipped(f.account)}
            onMultiplier={(n) => updateFollower(f.account, { multiplier: n })}
            onMaxQty={(n) => updateFollower(f.account, { maxQty: n })}
            onRemove={() => remove(f)}
            onArm={() => toggleArm(f)}
            onFlatten={() => onConfirm(flattenOneRequest(f.account, onSend))}
            onSkip={(on) => setSkip(f.account, on)}
          />
        ))}
        {group.followers.length === 0 && <li className="py-3 text-xs text-zinc-500">No followers yet.</li>}
      </ul>
    </section>
  )
}

function FollowerRow({ f, status, armed, skip, onMultiplier, onMaxQty, onRemove, onArm, onFlatten, onSkip }: {
  f: Member
  status: { text: string; tone: string }
  armed: boolean
  skip: boolean
  onMultiplier: (n: number) => void
  onMaxQty: (n: number) => void
  onRemove: () => void
  onArm: () => void
  onFlatten: () => void
  onSkip: (on: boolean) => void
}) {
  // One clean line by default: Arm, who it is and how it's doing, Flatten.
  // Size, max, skip and remove sit behind ⋯ — they change rarely, while Arm
  // and Flatten must always be one tap.
  const [open, setOpen] = useState(false)
  const [max, setMax] = useState(String(f.maxQty))
  useEffect(() => setMax(String(f.maxQty)), [f.maxQty])
  // Always fall back to the saved value: a refused entry must not stay on
  // screen looking saved. An accepted one comes straight back via f.maxQty.
  const commitMax = () => {
    const n = Number(max)
    if (max.trim() !== '' && n !== f.maxQty) onMaxQty(n)
    setMax(String(f.maxQty))
  }

  return (
    <li data-testid={`follower-row-${f.account}`} className="py-2">
      <div className="flex items-center gap-2">
        <button
          data-testid={`arm-${f.account}`}
          onClick={onArm}
          aria-pressed={armed}
          className={`w-16 shrink-0 min-h-[30px] rounded-full text-[11px] font-semibold ${armed ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-400'}`}
        >
          {armed ? 'Armed' : 'Arm'}
          {armed && <span className="sr-only"> · Disarm</span>}
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-sm text-zinc-100 truncate">{accountLabel(f.account)}</div>
          <div className="text-[10px] text-zinc-500">
            {isRealMoney(f.account, PINNED_ACCOUNT) && (
              <><span data-testid={`real-money-${f.account}`} className="font-bold text-red-400">REAL MONEY</span> · </>
            )}
            <span className={status.tone}>{status.text}</span> · ×{f.multiplier} · max {f.maxQty}{skip && ' · skips flatten all'}
          </div>
        </div>
        <button
          data-testid={`flatten-${f.account}`}
          onClick={onFlatten}
          className="shrink-0 px-2 min-h-[30px] rounded-lg text-[11px] font-semibold text-red-300 border border-red-900/80 active:bg-red-950"
        >
          Flatten
        </button>
        <button
          data-testid={`more-${f.account}`}
          aria-label={`Settings for ${f.account}`}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className={`shrink-0 w-8 min-h-[30px] rounded-lg text-zinc-400 ${open ? 'bg-zinc-700' : 'bg-zinc-800'}`}
        >
          ⋯
        </button>
      </div>

      {open && (
        <div className="mt-2 ml-[4.5rem] flex flex-wrap items-center gap-x-3 gap-y-2 text-[11px] text-zinc-400">
          <label className="flex items-center gap-1">
            size
            <select
              data-testid={`mult-${f.account}`}
              value={f.multiplier}
              onChange={(e) => onMultiplier(Number(e.target.value))}
              className="min-h-[32px] rounded-lg bg-zinc-800 px-1.5 text-xs text-zinc-100"
            >
              {Array.from({ length: LIMITS.maxMultiplier }, (_, i) => i + 1).map((n) => <option key={n} value={n}>×{n}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1">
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
              className="w-12 min-h-[32px] rounded-lg bg-zinc-800 px-1.5 text-xs text-zinc-100"
            />
          </label>
          <label className="flex items-center gap-1.5">
            <input data-testid={`skip-${f.account}`} type="checkbox" checked={skip} onChange={(e) => onSkip(e.target.checked)} className="h-4 w-4" />
            skip in flatten all
          </label>
          <button
            data-testid={`remove-${f.account}`}
            onClick={onRemove}
            className="ml-auto px-2 min-h-[32px] rounded-lg text-zinc-400 underline underline-offset-2"
          >
            Remove
          </button>
        </div>
      )}
    </li>
  )
}
