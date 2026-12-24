// lib/copier/logic.ts
// Pure rules for the /copier tab. No imports on purpose: the unit tests run this
// file straight through Node's type stripping, and the browser, the API routes
// and the tests must all apply the exact same rules.
//
// The validation mirrors the phase 1 C# ConfigValidator
// (nt8/copier/core/Config.cs) word for word, so the tab refuses a config with
// the same reason the addon would. Keep the two in step.

export type Mode = 'off' | 'shadow' | 'live'

export interface Member { account: string; multiplier: number; maxQty: number; enabled: boolean }

export interface Group { id: string; name: string; leader: string; enabled: boolean; mode: Mode; followers: Member[] }

export interface CopierConfig { groups: Group[]; skipFlattenAll: string[] }

export const EMPTY_CONFIG: CopierConfig = { groups: [], skipFlattenAll: [] }

/** Same names, same order, as the C# CommandKind enum. */
export const COMMAND_KINDS = [
  'ArmGroup', 'DisarmGroup', 'DisarmAll', 'ArmFollower', 'DisarmFollower', 'Flatten', 'FlattenAll', 'FlattenPA',
] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

export const LIMITS = {
  minMultiplier: 1, maxMultiplier: 10, minMaxQty: 1, maxMaxQty: 100,
  maxGroups: 20, maxFollowers: 100, maxName: 40,
} as const

const MODES: readonly string[] = ['off', 'shadow', 'live']

const key = (a: unknown): string => (typeof a === 'string' ? a.trim().toUpperCase() : '')
const clean = (a: unknown): string => (typeof a === 'string' ? a.trim() : '')

/** Account ids compare trimmed and case-insensitively, like C# Acct.Cmp. */
export function sameAccount(a: string, b: string): boolean {
  const ka = key(a)
  return ka.length > 0 && ka === key(b)
}

/** Empty list = valid. Each entry is a plain-English reason. */
export function validateConfig(c: unknown): string[] {
  const errors: string[] = []
  const cfg = c as Partial<CopierConfig> | null
  if (!cfg || typeof cfg !== 'object' || !Array.isArray(cfg.groups)) return ['config is empty']
  if (cfg.skipFlattenAll !== undefined && !Array.isArray(cfg.skipFlattenAll)) errors.push('skip list must be a list')
  if (cfg.groups.length > LIMITS.maxGroups) errors.push(`too many groups (max ${LIMITS.maxGroups})`)

  const ids = new Set<string>()
  for (const raw of cfg.groups) {
    const g = (raw ?? {}) as Partial<Group>
    const gid = clean(g.id)
    if (gid.length === 0) errors.push('a group has no id')
    else if (ids.has(key(gid))) errors.push(`group id ${gid} is used twice`)
    else ids.add(key(gid))
    if (clean(g.name).length > LIMITS.maxName) errors.push(`group ${gid} name is longer than ${LIMITS.maxName} characters`)
    if (!MODES.includes(g.mode as string)) errors.push(`group ${gid} mode must be off, shadow or live`)
    if (typeof g.enabled !== 'boolean') errors.push(`group ${gid} enabled must be true or false`)
    const leader = clean(g.leader)
    if (leader.length === 0) { errors.push(`group ${gid} has no leader`); continue }

    const followers = Array.isArray(g.followers) ? g.followers : []
    if (followers.length > LIMITS.maxFollowers) errors.push(`group ${gid} has more than ${LIMITS.maxFollowers} followers`)
    const seen = new Set<string>()
    for (const rawF of followers) {
      const f = (rawF ?? {}) as Partial<Member>
      const acct = clean(f.account)
      if (acct.length === 0) { errors.push(`group ${gid} has a follower with no account`); continue }
      if (sameAccount(acct, leader)) errors.push(`${acct} cannot follow itself in group ${gid}`)
      else if (seen.has(key(acct))) errors.push(`${acct} is in group ${gid} twice`)
      else seen.add(key(acct))
      if (typeof f.enabled !== 'boolean') errors.push(`${acct} enabled must be true or false`)
      errors.push(...bound(acct, 'multiplier', f.multiplier, LIMITS.minMultiplier, LIMITS.maxMultiplier))
      errors.push(...bound(acct, 'max qty', f.maxQty, LIMITS.minMaxQty, LIMITS.maxMaxQty))
    }
  }

  // An account may follow many groups, but may lead only one enabled group.
  const leads = new Map<string, string[]>()
  const names = new Map<string, string>()
  for (const raw of cfg.groups) {
    const g = (raw ?? {}) as Partial<Group>
    const leader = clean(g.leader)
    if (!g.enabled || leader.length === 0) continue
    leads.set(key(leader), [...(leads.get(key(leader)) ?? []), clean(g.id)])
    if (!names.has(key(leader))) names.set(key(leader), leader)
  }
  for (const [k, gids] of leads) {
    if (gids.length > 1) errors.push(`${names.get(k)} leads more than one enabled group (${gids.join(', ')})`)
  }
  return errors
}

function bound(acct: string, what: string, v: unknown, min: number, max: number): string[] {
  if (typeof v !== 'number' || !Number.isFinite(v)) return [`${acct} ${what} must be a number`]
  if (!Number.isInteger(v)) return [`${acct} ${what} ${v} must be a whole number`]
  if (v < min || v > max) return [`${acct} ${what} ${v} must be ${min}-${max}`]
  return []
}

/**
 * Copies only the known fields, trimmed, so stored config never carries stray
 * spaces or extra keys from a request body. Call after validateConfig passes.
 */
export function normalizeConfig(c: CopierConfig): CopierConfig {
  return {
    groups: c.groups.map((g) => ({
      id: clean(g.id),
      name: clean(g.name),
      leader: clean(g.leader),
      enabled: g.enabled,
      mode: g.mode,
      followers: g.followers.map((f) => ({
        account: clean(f.account), multiplier: f.multiplier, maxQty: f.maxQty, enabled: f.enabled,
      })),
    })),
    skipFlattenAll: (c.skipFlattenAll ?? []).map(clean).filter((a) => a.length > 0),
  }
}

/** Enabled groups the account follows (it may follow several: no double copy). */
export function groupsFollowing(config: CopierConfig, account: string): Group[] {
  return config.groups.filter((g) => g.enabled && g.followers.some((f) => sameAccount(f.account, account)))
}

/**
 * Who a Flatten all / Flatten PA would close, as a preview for the confirm
 * prompt. The addon recomputes this when it applies the command (C#
 * Commands.cs): FlattenAll = leaders + followers of enabled groups;
 * FlattenPA = every live PA account. Both leave out the skip list.
 */
export function flattenTargets(
  kind: 'FlattenAll' | 'FlattenPA',
  config: CopierConfig,
  liveAccounts: string[],
  isPA: (id: string) => boolean,
): { close: string[]; skipped: string[] } {
  const candidates: string[] = []
  if (kind === 'FlattenAll') {
    for (const g of config.groups.filter((x) => x.enabled)) {
      candidates.push(g.leader, ...g.followers.map((f) => f.account))
    }
  } else {
    candidates.push(...liveAccounts.filter((a) => isPA(a)))
  }
  const seen = new Set<string>()
  const close: string[] = []
  const skipped: string[] = []
  for (const raw of candidates) {
    const a = clean(raw)
    if (a.length === 0 || seen.has(key(a))) continue
    seen.add(key(a))
    if (config.skipFlattenAll.some((s) => sameAccount(s, a))) skipped.push(a)
    else close.push(a)
  }
  return { close, skipped }
}

export function isRealMoney(account: string, pinned: string): boolean {
  return key(account).includes(key(pinned)) && key(pinned).length > 0
}

export type ShownStatus = 'pending' | 'applied' | 'rejected' | 'expired' | 'not applied'

/** A command nobody answered is never shown as done (spec §7.3). */
export const NOT_APPLIED_AFTER_MS = 10_000

export function shownStatus(cmd: { status: string; created_at: string }, nowMs: number): ShownStatus {
  if (cmd.status === 'applied' || cmd.status === 'rejected' || cmd.status === 'expired') return cmd.status
  const age = nowMs - Date.parse(cmd.created_at)
  return age >= NOT_APPLIED_AFTER_MS ? 'not applied' : 'pending'
}
