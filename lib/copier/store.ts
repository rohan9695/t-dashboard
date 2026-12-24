// lib/copier/store.ts
// Data access for the /copier tab. Server-side only (service role). Every
// Supabase error is thrown, never turned into an empty result — an empty list
// that really meant "the read failed" is how this project has lost data
// before (CLAUDE.md rule 11).
import { createServiceClient } from '@/lib/supabase/server'
import { EMPTY_CONFIG, validateConfig, type CopierConfig, type CommandKind } from '@/lib/copier/logic'

export interface CopierStateRow {
  account_id: string
  armed: boolean
  expected_pos: number | null
  actual_pos: number | null
  working_orders: number | null
  flatten_status: string | null
  last_error: string | null
  updated_at: string
}

export interface CommandRow {
  id: string
  kind: CommandKind
  group_id: string | null
  account_id: string | null
  created_at: string
  status: 'pending' | 'applied' | 'rejected' | 'expired'
  reason: string | null
  applied_at: string | null
}

export interface AlertRow {
  id: number
  kind: string
  account_id: string | null
  message: string
  urgent: boolean
  created_at: string
  read_at: string | null
}

export interface Heartbeat { seen_at: string | null; applied_version: number | null }

export interface StateResponse {
  config: CopierConfig
  version: number
  configError: string | null
  accounts: { account_id: string }[]
  state: CopierStateRow[]
  heartbeat: Heartbeat | null
  commands: CommandRow[]
  alerts: AlertRow[]
  now: string
}

export class StoreError extends Error {}

function check<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new StoreError(r.error.message)
  return r.data
}

export async function readState(): Promise<StateResponse> {
  const db = createServiceClient()
  const [cfg, accounts, state, hb, commands, alerts] = await Promise.all([
    db.from('copier_config').select('version,config').eq('id', 1).maybeSingle(),
    db.from('accounts').select('account_id,hidden').order('account_id'),
    db.from('copier_state').select('*'),
    db.from('copier_heartbeat').select('seen_at,applied_version').eq('id', 1).maybeSingle(),
    db.from('copier_commands').select('*').order('created_at', { ascending: false }).limit(50),
    db.from('copier_alerts').select('*').is('read_at', null).order('created_at', { ascending: false }).limit(100),
  ])

  const cfgRow = check(cfg) as { version: number; config: unknown } | null
  let config: CopierConfig = EMPTY_CONFIG
  let configError: string | null = null
  if (!cfgRow) {
    configError = 'copier config row missing (migration 008 not applied?)'
  } else {
    const errs = validateConfig(cfgRow.config)
    if (errs.length) configError = `stored config is invalid: ${errs[0]}`
    else config = cfgRow.config as CopierConfig
  }

  // Filtered here rather than in the query so a null `hidden` counts as live
  // and the mock and the real database agree.
  const live = (check(accounts) as { account_id: string; hidden?: boolean | null }[])
    .filter((a) => a.hidden !== true)
    .map((a) => ({ account_id: a.account_id }))

  return {
    config,
    version: cfgRow ? Number(cfgRow.version) : 0,
    configError,
    accounts: live,
    state: check(state) as CopierStateRow[],
    heartbeat: (check(hb) as Heartbeat | null) ?? null,
    commands: check(commands) as CommandRow[],
    alerts: check(alerts) as AlertRow[],
    now: new Date().toISOString(),
  }
}

/** Writes version+1 only if the stored version is still `version`. Returns the new version, or null on conflict. */
export async function saveConfig(version: number, config: CopierConfig): Promise<number | null> {
  const db = createServiceClient()
  const rows = check(
    await db.from('copier_config')
      .update({ version: version + 1, config, updated_at: new Date().toISOString() })
      .eq('id', 1).eq('version', version)
      .select('version'),
  ) as { version: number }[]
  return rows.length === 1 ? Number(rows[0].version) : null
}

export async function insertCommand(kind: CommandKind, groupId: string | null, account: string | null): Promise<string> {
  const db = createServiceClient()
  const row = check(
    await db.from('copier_commands').insert({ kind, group_id: groupId, account_id: account }).select('id').single(),
  ) as { id: string }
  return row.id
}

/** Marks the given unread alerts read (all unread when ids is empty). Returns how many changed. */
export async function markAlertsRead(ids: number[]): Promise<number> {
  const db = createServiceClient()
  let q = db.from('copier_alerts').update({ read_at: new Date().toISOString() }).is('read_at', null)
  if (ids.length) q = q.in('id', ids)
  const rows = check(await q.select('id')) as { id: number }[]
  return rows.length
}
