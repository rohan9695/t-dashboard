'use client'
// components/copier/useCopierState.ts
// The Copier tab's single source of data: one bulk GET /api/copier/state every
// 3s (never one request per account), skipped while the previous read is still
// in flight, plus the two writes — save config and send a command.

import { useCallback, useEffect, useRef, useState } from 'react'
import { validateConfig, type CopierConfig, type CommandKind } from '@/lib/copier/logic'
import type { StateResponse } from '@/lib/copier/store'

export const POLL_MS = 3_000

export type SaveResult = { ok: true } | { ok: false; errors: string[] }

export interface LastSave { version: number; at: number }

export function useCopierState() {
  const [data, setData] = useState<StateResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [lastSave, setLastSave] = useState<LastSave | null>(null)
  const inFlight = useRef(false)
  const again = useRef(false)
  const skew = useRef(0)
  // A read that overlaps a save may carry the settings from before it. Count
  // saves so such a read is thrown away instead of flipping the screen back
  // (and handing the next save an old version, which would look like a conflict).
  const savesRunning = useRef(0)
  const saveGen = useRef(0)

  const refresh = useCallback(async (): Promise<void> => {
    // A poll overlapping the last one is skipped, but a refresh asked for after
    // a write must not be lost: remember it and run once the read finishes.
    if (inFlight.current) { again.current = true; return }
    inFlight.current = true
    const gen = saveGen.current
    try {
      const r = await fetch('/api/copier/state', { cache: 'no-store' })
      if (!r.ok) throw new Error(`copier data unavailable (HTTP ${r.status})`)
      const j = (await r.json()) as StateResponse
      skew.current = Date.parse(j.now) - Date.now()
      // Mid-save: drop it; the save re-reads when it ends. Save ended meanwhile: read again now.
      if (savesRunning.current > 0) return
      if (gen !== saveGen.current) { again.current = true; return }
      setData(j)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      inFlight.current = false
      if (again.current) { again.current = false; void refresh() }
    }
  }, [])

  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(t)
  }, [refresh])

  const saveConfig = useCallback(async (next: CopierConfig): Promise<SaveResult> => {
    if (!data) return { ok: false, errors: ['copier data not loaded yet'] }
    const errors = validateConfig(next)
    if (errors.length) return { ok: false, errors }
    setSaving(true)
    savesRunning.current++
    saveGen.current++
    // Show the change at once (a toggle must not snap back while saving). On any
    // failure the next read puts back what the server really holds.
    const baseVersion = data.version
    setData((d) => (d ? { ...d, config: next } : d))
    try {
      const r = await fetch('/api/copier/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: baseVersion, config: next }),
      })
      const j = (await r.json().catch(() => ({}))) as { version?: number; errors?: string[]; error?: string }
      if (r.status === 409) { void refresh(); return { ok: false, errors: [j.error ?? 'config changed elsewhere, reload'] } }
      if (!r.ok || typeof j.version !== 'number') { void refresh(); return { ok: false, errors: j.errors ?? [j.error ?? `save failed (HTTP ${r.status})`] } }
      // Move to the new version at once, so a quick second edit doesn't
      // collide with our own first one.
      setData((d) => (d ? { ...d, config: next, version: j.version as number } : d))
      setLastSave({ version: j.version, at: Date.now() })
      void refresh()
      return { ok: true }
    } catch (e) {
      void refresh()
      return { ok: false, errors: [e instanceof Error ? e.message : String(e)] }
    } finally {
      savesRunning.current--
      saveGen.current++
      setSaving(false)
    }
  }, [data, refresh])

  const send = useCallback(async (cmd: { kind: CommandKind; groupId?: string; account?: string }): Promise<string | null> => {
    try {
      const r = await fetch('/api/copier/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cmd),
      })
      const j = (await r.json().catch(() => ({}))) as { id?: string }
      void refresh()
      return r.ok && j.id ? j.id : null
    } catch {
      return null
    }
  }, [refresh])

  /** Marks alerts read (empty list = all unread), then re-reads. Returns false if the write failed. */
  const markAlertsRead = useCallback(async (ids: number[]): Promise<boolean> => {
    try {
      const r = await fetch('/api/copier/alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids }),
      })
      void refresh()
      return r.ok
    } catch {
      return false
    }
  }, [refresh])

  /** Server clock, so "10 s without an answer" doesn't depend on the phone's clock. */
  const nowMs = useCallback(() => Date.now() + skew.current, [])

  return { data, error, saving, lastSave, refresh, saveConfig, send, markAlertsRead, nowMs }
}
