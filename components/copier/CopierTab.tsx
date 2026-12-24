'use client'
// components/copier/CopierTab.tsx
// The Copier tab: copy groups and their followers. Owns the data hook and the
// confirm sheet; every change is one whole-config save to /api/copier/config.

import Link from 'next/link'
import { useState } from 'react'
import { sameAccount, type CommandKind, type CopierConfig, type Member } from '@/lib/copier/logic'
import { useCopierState, type LastSave } from './useCopierState'
import { GroupTabs, newGroupId } from './GroupTabs'
import { GroupPanel } from './GroupPanel'
import { AddAccounts } from './AddAccounts'
import { ConfirmSheet, type ConfirmRequest } from './ConfirmSheet'
import { Controls, onlineText } from './Controls'
import { CommandStatus, type SentCommand } from './CommandStatus'
import { AlertsList } from './AlertsList'
import type { StateResponse } from '@/lib/copier/store'

const NOT_APPLIED_MS = 10_000

export function configStatus(data: StateResponse, saving: boolean, lastSave: LastSave | null, nowMs: number): string {
  if (saving) return 'Saving…'
  const applied = data.heartbeat?.applied_version ?? -1
  if (lastSave) {
    if (applied >= lastSave.version) return 'Applied'
    return nowMs - lastSave.at >= NOT_APPLIED_MS ? 'Not applied — copier offline?' : 'Waiting for copier…'
  }
  if (data.version === 0) return ''
  return applied >= data.version ? 'Applied' : 'Not applied yet by the copier'
}

export function CopierTab() {
  const { data, error, saving, lastSave, saveConfig, send, markAlertsRead, nowMs } = useCopierState()
  const [selected, setSelected] = useState<string | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)
  const [adding, setAdding] = useState(false)
  const [sent, setSent] = useState<SentCommand[]>([])
  const [sendError, setSendError] = useState<string | null>(null)

  const sendTracked = async (cmd: { kind: CommandKind; groupId?: string; account?: string }) => {
    const id = await send(cmd)
    if (!id) { setSendError(`Couldn't send ${cmd.kind} — check the connection and try again.`); return }
    setSendError(null)
    setSent((s) => [{ id, ...cmd, created_at: new Date(nowMs()).toISOString() }, ...s].slice(0, 5))
  }

  const save = async (next: CopierConfig) => {
    const r = await saveConfig(next)
    setErrors(r.ok ? [] : r.errors)
    return r.ok
  }

  const config = data?.config
  const group = config?.groups.find((g) => g.id === selected) ?? config?.groups[0] ?? null
  const accounts = data?.accounts.map((a) => a.account_id) ?? []

  const createGroup = async (leader: string) => {
    if (!config) return
    const { id, n } = newGroupId(config.groups)
    const ok = await save({ ...config, groups: [...config.groups, { id, name: `Group ${n}`, leader, enabled: false, mode: 'off', followers: [] }] })
    if (ok) setSelected(id)
  }

  const addFollowers = async (ids: string[]) => {
    if (!config || !group) return
    const fresh: Member[] = ids
      .filter((a) => !group.followers.some((f) => sameAccount(f.account, a)))
      .map((account) => ({ account, multiplier: 1, maxQty: 10, enabled: true }))
    const ok = await save({ ...config, groups: config.groups.map((g) => (g.id === group.id ? { ...g, followers: [...g.followers, ...fresh] } : g)) })
    if (ok) setAdding(false)
  }

  return (
    <div data-testid="copier-tab" className="min-h-screen flex flex-col header-safe">
      <main className="flex-1 px-3 py-4 space-y-3 max-w-2xl mx-auto w-full">
        <div className="flex items-center justify-between gap-2">
          <Link
            href="/"
            prefetch={false}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-800 text-zinc-400 text-[11px] font-medium active:bg-zinc-700 transition-colors min-h-[36px]"
          >
            ← Dashboard
          </Link>
          <h1 className="text-sm font-semibold text-zinc-200">Copier</h1>
          <span className="w-[5.5rem]" aria-hidden />
        </div>

        {data && (
          <p className="text-[11px] text-zinc-400">
            <span data-testid="copier-online" className={onlineText(data.heartbeat, nowMs()) === 'Copier online' ? 'text-emerald-400' : 'text-amber-400'}>
              {onlineText(data.heartbeat, nowMs())}
            </span>
            <span data-testid="config-status">
              {configStatus(data, saving, lastSave, Date.now()) && ` · Settings ${configStatus(data, saving, lastSave, Date.now())}`}
            </span>
          </p>
        )}

        {error && <p className="rounded-lg bg-red-950/60 border border-red-900 p-2 text-xs text-red-300">{error}</p>}
        {data?.configError && <p className="rounded-lg bg-red-950/60 border border-red-900 p-2 text-xs text-red-300">{data.configError}</p>}
        {errors.length > 0 && (
          <ul data-testid="config-errors" className="rounded-lg bg-amber-950/60 border border-amber-900 p-2 text-xs text-amber-200 space-y-0.5">
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}

        {!data && !error && <p data-testid="copier-loading" className="text-xs text-zinc-500">Loading…</p>}
        {sendError && <p className="rounded-lg bg-red-950/60 border border-red-900 p-2 text-xs text-red-300">{sendError}</p>}

        {data && config && (
          <>
            <AlertsList
              alerts={data.alerts}
              nowMs={nowMs()}
              onRead={(ids) => void markAlertsRead(ids).then((ok) => setSendError(ok ? null : "Couldn't mark alerts read — try again."))}
            />
            <Controls
              config={config}
              accounts={accounts}
              onConfirm={setConfirm}
              onSend={(cmd) => void sendTracked(cmd)}
            />
            <CommandStatus sent={sent} commands={data.commands} nowMs={nowMs()} />
            <GroupTabs groups={config.groups} selected={group?.id ?? null} accounts={accounts} onSelect={setSelected} onCreate={createGroup} />
            {group && (
              <GroupPanel
                group={group}
                config={config}
                accounts={accounts}
                state={data.state}
                onSave={(next) => void save(next)}
                onConfirm={setConfirm}
                onAddAccounts={() => setAdding(true)}
                onSend={(cmd) => void sendTracked(cmd)}
              />
            )}
            {adding && group && (
              <AddAccounts accounts={accounts} group={group} config={config} onAdd={(ids) => void addFollowers(ids)} onClose={() => setAdding(false)} />
            )}
          </>
        )}
      </main>
      <ConfirmSheet req={confirm} onClose={() => setConfirm(null)} />
    </div>
  )
}
