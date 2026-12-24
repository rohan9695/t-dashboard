'use client'
// components/copier/GroupTabs.tsx
// One tab per copy group, plus "+ New group" (pick a leader, then create).
// New groups start switched OFF in mode "off": nothing copies until the
// trader turns a group on.

import { useState } from 'react'
import type { Group } from '@/lib/copier/logic'
import { accountLabel } from './labels'

export function newGroupId(groups: Group[]): { id: string; n: number } {
  for (let n = 1; ; n++) {
    const id = `g${n}`
    if (!groups.some((g) => g.id === id)) return { id, n }
  }
}

export function GroupTabs({ groups, selected, accounts, onSelect, onCreate }: {
  groups: Group[]
  selected: string | null
  accounts: string[]
  onSelect: (id: string) => void
  onCreate: (leader: string) => void
}) {
  const [creating, setCreating] = useState(false)
  const [leader, setLeader] = useState('')

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {groups.map((g) => (
          <button
            key={g.id}
            data-testid={`group-tab-${g.id}`}
            onClick={() => onSelect(g.id)}
            className={`shrink-0 px-3 min-h-[36px] rounded-lg text-xs font-medium ${selected === g.id ? 'bg-zinc-200 text-zinc-900' : 'bg-zinc-800 text-zinc-400'}`}
          >
            {g.name || g.id}: {accountLabel(g.leader)} → {g.followers.length}
            {!g.enabled && <span className="ml-1 opacity-60">(off)</span>}
          </button>
        ))}
        <button
          data-testid="new-group"
          onClick={() => setCreating(true)}
          className="shrink-0 px-3 min-h-[36px] rounded-lg text-xs font-medium bg-zinc-900 border border-dashed border-zinc-700 text-zinc-400"
        >
          + New group
        </button>
      </div>

      {creating && (
        <div className="flex gap-2 items-center rounded-xl bg-zinc-900 border border-zinc-800 p-3">
          <select
            data-testid="new-group-leader"
            value={leader}
            onChange={(e) => setLeader(e.target.value)}
            className="flex-1 min-h-[36px] rounded-lg bg-zinc-800 px-2 text-sm text-zinc-100"
          >
            <option value="">Pick the leader…</option>
            {accounts.map((a) => <option key={a} value={a}>{accountLabel(a)} · {a}</option>)}
          </select>
          <button
            data-testid="create-group"
            disabled={!leader}
            onClick={() => { onCreate(leader); setCreating(false); setLeader('') }}
            className="px-3 min-h-[36px] rounded-lg bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40"
          >
            Create
          </button>
          <button onClick={() => setCreating(false)} className="px-2 min-h-[36px] text-xs text-zinc-400">Cancel</button>
        </div>
      )}
    </div>
  )
}
