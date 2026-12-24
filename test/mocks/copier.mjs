// test/mocks/copier.mjs
// The copier tables for the mock Supabase, plus a FAKE ADDON standing in for
// the NT8 copier until phase 3. Loaded by test/mocks/supabase.mjs through one
// delegate line; returns true when it handled the request.
//
// Like the main mock, it implements only the PostgREST calls the copier routes
// make, and anything else under /rest/v1/copier_* fails loudly with a 404.
//
// Fake addon (control: GET /__copier/addon?mode=apply|reject|silent):
//   apply   ~800ms after a command is inserted, marks it applied; after a
//           config save, reports that version in the heartbeat.
//   reject  same timing, marks commands rejected ('sandbox: refused').
//   silent  never answers — the PC-is-off case.

import { randomUUID } from 'node:crypto'

const ADDON_DELAY_MS = 800
const EMPTY = { groups: [], skipFlattenAll: [] }

let config, heartbeat, stateRows, commands, alerts, nextAlertId, addonMode, timers, saveDelayMs

function reset() {
  for (const t of timers ?? []) clearTimeout(t)
  timers = []
  config = { id: 1, version: 0, config: structuredClone(EMPTY), updated_at: new Date().toISOString() }
  heartbeat = null
  stateRows = new Map()
  commands = []
  alerts = []
  nextAlertId = 1
  addonMode = 'apply'
  saveDelayMs = 0
}
reset()

const later = (fn) => { timers.push(setTimeout(fn, ADDON_DELAY_MS)) }

/** PostgREST filter value, e.g. "eq.5" → ['eq','5']; "in.(1,2)" → ['in',['1','2']]. */
function filter(url, col) {
  const v = url.searchParams.get(col)
  if (v == null) return null
  const dot = v.indexOf('.')
  const op = v.slice(0, dot)
  const arg = v.slice(dot + 1)
  if (op === 'in') return ['in', arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, ''))]
  return [op, arg]
}

function matches(row, url, cols) {
  for (const col of cols) {
    const f = filter(url, col)
    if (!f) continue
    const [op, arg] = f
    const val = row[col]
    if (op === 'eq' && String(val) !== arg) return false
    if (op === 'is' && arg === 'null' && val != null) return false
    if (op === 'in' && !arg.includes(String(val))) return false
  }
  return true
}

function pick(row, url) {
  const sel = url.searchParams.get('select')
  if (!sel || sel === '*') return row
  return Object.fromEntries(sel.split(',').map((k) => [k, row[k]]))
}

function respond(req, res, send, rows, url, code = 200) {
  const out = rows.map((r) => pick(r, url))
  if ((req.headers.accept ?? '').includes('pgrst.object')) {
    return out.length === 1 ? send(res, code, out[0]) : send(res, 406, { message: `expected 1 row, got ${out.length}` })
  }
  return send(res, code, out)
}

function ordered(rows, url) {
  const order = url.searchParams.get('order')
  let out = [...rows]
  if (order) {
    const [col, dir] = order.split('.')
    out.sort((a, b) => (a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0) * (dir === 'desc' ? -1 : 1))
  }
  const limit = Number(url.searchParams.get('limit'))
  return limit > 0 ? out.slice(0, limit) : out
}

export async function handleCopier(req, res, url, send, readBody) {
  const path = url.pathname

  // The main mock's reset also clears this module; returning false lets the
  // main reset carry on.
  if (path === '/__reset') { reset(); return false }

  if (path === '/__copier/addon') {
    addonMode = url.searchParams.get('mode') ?? 'apply'
    send(res, 200, { mode: addonMode }); return true
  }
  // Slow config saves down, so a test can land a 3s poll in the middle of one.
  if (path === '/__copier/save-delay') {
    saveDelayMs = Number(url.searchParams.get('ms') ?? 0)
    send(res, 200, { ms: saveDelayMs }); return true
  }
  if (path === '/__copier/commands') { send(res, 200, commands); return true }
  if (path === '/__copier/config') { send(res, 200, config); return true }
  if (path === '/__copier/seed') {
    const body = (await readBody(req)) ?? {}
    if (body.configRow) config = { ...config, ...body.configRow }
    if (body.heartbeat !== undefined) heartbeat = body.heartbeat
    for (const s of body.state ?? []) stateRows.set(s.account_id, { updated_at: new Date().toISOString(), ...s })
    for (const a of body.alerts ?? []) {
      alerts.push({ id: nextAlertId++, kind: 'test', account_id: null, urgent: false, read_at: null, created_at: new Date().toISOString(), ...a })
    }
    send(res, 200, { ok: true }); return true
  }

  if (!path.startsWith('/rest/v1/copier_')) return false
  const table = path.slice('/rest/v1/'.length)

  if (table === 'copier_config') {
    if (req.method === 'GET') { respond(req, res, send, matches(config, url, ['id']) ? [config] : [], url); return true }
    if (req.method === 'PATCH') {
      const body = await readBody(req)
      if (saveDelayMs > 0) await new Promise((r) => setTimeout(r, saveDelayMs))
      if (!matches(config, url, ['id', 'version'])) { respond(req, res, send, [], url); return true }
      config = { ...config, ...body }
      const v = config.version
      if (addonMode !== 'silent') later(() => { heartbeat = { id: 1, seen_at: new Date().toISOString(), applied_version: v } })
      respond(req, res, send, [config], url); return true
    }
  }

  if (table === 'copier_heartbeat' && req.method === 'GET') {
    // The fake addon is alive unless silent: every read sees a fresh heartbeat.
    if (heartbeat && addonMode !== 'silent') heartbeat = { ...heartbeat, seen_at: new Date().toISOString() }
    respond(req, res, send, heartbeat ? [heartbeat] : [], url); return true
  }

  if (table === 'copier_state' && req.method === 'GET') {
    respond(req, res, send, [...stateRows.values()], url); return true
  }

  if (table === 'copier_commands') {
    if (req.method === 'GET') { respond(req, res, send, ordered(commands, url), url); return true }
    if (req.method === 'POST') {
      const body = await readBody(req)
      const row = { id: randomUUID(), status: 'pending', reason: null, applied_at: null, group_id: null, account_id: null, ...body, created_at: new Date().toISOString() }
      commands.push(row)
      if (addonMode === 'apply' || addonMode === 'reject') {
        later(() => {
          row.status = addonMode === 'reject' ? 'rejected' : 'applied'
          row.reason = addonMode === 'reject' ? 'sandbox: refused' : null
          row.applied_at = new Date().toISOString()
        })
      }
      respond(req, res, send, [row], url, 201); return true
    }
  }

  if (table === 'copier_alerts') {
    if (req.method === 'GET') { respond(req, res, send, ordered(alerts.filter((a) => matches(a, url, ['read_at'])), url), url); return true }
    if (req.method === 'PATCH') {
      const body = await readBody(req)
      const hit = alerts.filter((a) => matches(a, url, ['id', 'read_at']))
      for (const a of hit) Object.assign(a, body)
      respond(req, res, send, hit, url); return true
    }
  }

  send(res, 404, { message: `mock copier: unhandled ${req.method} ${path}` })
  return true
}
