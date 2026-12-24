// test/integration/copier-api.test.mjs
// The /api/copier/* routes against the mock database and its fake addon
// (test/mocks/copier.mjs). The fake addon answers commands after ~800ms the
// way the real NT8 addon will in phase 3: applied, refused, or silence.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { APP, DB, API_KEY, resetAll, seed, account } from '../helpers.mjs'

beforeEach(resetAll)

const H = { 'X-Api-Key': API_KEY, Cookie: 'td_copier_sandbox=1', 'Content-Type': 'application/json' }
const get = (p) => fetch(`${APP}${p}`, { headers: H })
const send = (method, p, body) => fetch(`${APP}${p}`, { method, headers: H, body: JSON.stringify(body) })
const state = async () => (await get('/api/copier/state')).json()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const addon = (mode) => fetch(`${DB}/__copier/addon?mode=${mode}`)
const seedCopier = (body) => fetch(`${DB}/__copier/seed`, { method: 'POST', body: JSON.stringify(body) })

const m = (account) => ({ account, multiplier: 1, maxQty: 10, enabled: true })
const cfgAB = { groups: [{ id: 'g1', name: 'Main', leader: 'A', enabled: true, mode: 'off', followers: [m('B')] }], skipFlattenAll: [] }

async function until(label, fn, timeout = 5000) {
  const end = Date.now() + timeout
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`)
    await sleep(150)
  }
}

describe('copier api', () => {
  test('state_empty_defaults', async () => {
    const r = await get('/api/copier/state')
    assert.equal(r.status, 200)
    const s = await r.json()
    assert.deepEqual(s.config, { groups: [], skipFlattenAll: [] })
    assert.equal(s.version, 0)
    assert.equal(s.configError, null)
    assert.deepEqual(s.commands, [])
    assert.deepEqual(s.alerts, [])
    assert.ok(typeof s.now === 'string')
  })

  test('config_save_valid_bumps_version', async () => {
    const r = await send('PUT', '/api/copier/config', { version: 0, config: cfgAB })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { version: 1 })
    const s = await state()
    assert.equal(s.version, 1)
    assert.equal(s.config.groups[0].leader, 'A')
  })

  test('config_save_trims_and_drops_extra_fields', async () => {
    const dirty = { groups: [{ ...cfgAB.groups[0], leader: ' A ', junk: true }], skipFlattenAll: [' B '] }
    assert.equal((await send('PUT', '/api/copier/config', { version: 0, config: dirty })).status, 200)
    const g = (await state()).config.groups[0]
    assert.equal(g.leader, 'A')
    assert.equal('junk' in g, false)
  })

  test('config_save_invalid_400', async () => {
    const bad = { groups: [{ ...cfgAB.groups[0], followers: [m('A')] }], skipFlattenAll: [] }
    const r = await send('PUT', '/api/copier/config', { version: 0, config: bad })
    assert.equal(r.status, 400)
    assert.ok((await r.json()).errors.includes('A cannot follow itself in group g1'))
    assert.equal((await state()).version, 0)
  })

  test('config_save_conflict_409', async () => {
    const first = await send('PUT', '/api/copier/config', { version: 0, config: cfgAB })
    const second = await send('PUT', '/api/copier/config', { version: 0, config: cfgAB })
    assert.equal(first.status, 200)
    assert.equal(second.status, 409)
    assert.equal((await second.json()).error, 'config changed elsewhere, reload')
  })

  test('config_save_bad_body_400', async () => {
    assert.equal((await send('PUT', '/api/copier/config', { config: cfgAB })).status, 400)       // no version
    assert.equal((await send('PUT', '/api/copier/config', { version: 0 })).status, 400)          // no config
  })

  test('fake_addon_confirms_config', async () => {
    await send('PUT', '/api/copier/config', { version: 0, config: cfgAB })
    await until('heartbeat to report version 1', async () => (await state()).heartbeat?.applied_version === 1)
  })

  test('command_insert_and_fake_addon_applies', async () => {
    const r = await send('POST', '/api/copier/command', { kind: 'DisarmAll' })
    assert.equal(r.status, 200)
    const { id } = await r.json()
    assert.ok(id)
    const s0 = await state()
    assert.equal(s0.commands[0].id, id)
    assert.equal(s0.commands[0].status, 'pending')
    await until('applied', async () => (await state()).commands[0].status === 'applied')
  })

  test('command_rejected_mode', async () => {
    await addon('reject')
    await send('POST', '/api/copier/command', { kind: 'DisarmAll' })
    const c = await until('rejected', async () => {
      const x = (await state()).commands[0]
      return x.status === 'rejected' && x
    })
    assert.equal(c.reason, 'sandbox: refused')
  })

  test('command_silent_mode_stays_pending', async () => {
    await addon('silent')
    await send('POST', '/api/copier/command', { kind: 'DisarmAll' })
    await sleep(1500)
    assert.equal((await state()).commands[0].status, 'pending')
  })

  test('command_validation', async () => {
    assert.equal((await send('POST', '/api/copier/command', { kind: 'Nuke' })).status, 400)
    assert.equal((await send('POST', '/api/copier/command', { kind: 'Flatten' })).status, 400)
    assert.equal((await send('POST', '/api/copier/command', { kind: 'ArmGroup' })).status, 400)
    assert.equal((await send('POST', '/api/copier/command', { kind: 'ArmFollower', groupId: 'g1' })).status, 400)
    assert.equal((await send('POST', '/api/copier/command', { kind: 'ArmFollower', groupId: 'g1', account: 'B' })).status, 200)
    assert.equal((await fetch(`${DB}/__copier/commands`).then((r) => r.json())).length, 1)
  })

  test('alerts_unread_and_mark_read', async () => {
    await seedCopier({ alerts: [{ kind: 'left_open', account_id: 'B', message: 'B still open', urgent: true }, { kind: 'test', message: 'daily test' }] })
    const s = await state()
    assert.equal(s.alerts.length, 2)
    const r = await send('POST', '/api/copier/alerts', { ids: [s.alerts[0].id] })
    assert.deepEqual(await r.json(), { read: 1 })
    assert.equal((await state()).alerts.length, 1)
    await send('POST', '/api/copier/alerts', { ids: [] })
    assert.equal((await state()).alerts.length, 0)
  })

  test('alerts_bad_ids_400', async () => {
    assert.equal((await send('POST', '/api/copier/alerts', { ids: ['x'] })).status, 400)
  })

  test('state_bad_config_row_reports_error', async () => {
    await seedCopier({ configRow: { version: 3, config: {} } })
    const r = await get('/api/copier/state')
    assert.equal(r.status, 200)
    const s = await r.json()
    assert.deepEqual(s.config, { groups: [], skipFlattenAll: [] })
    assert.equal(s.configError, 'stored config is invalid: config is empty')
    assert.equal(s.version, 3)
  })

  test('state_lists_live_accounts_only', async () => {
    await seed(account('X1', 50000, { hidden: true }))
    await seed(account('Y1', 50000))
    assert.deepEqual((await state()).accounts, [{ account_id: 'Y1' }])
  })

  test('state_includes_per_account_state', async () => {
    await seedCopier({ state: [{ account_id: 'B', armed: true, expected_pos: 1, actual_pos: 0, working_orders: 1 }] })
    const s = await state()
    assert.equal(s.state.length, 1)
    assert.equal(s.state[0].account_id, 'B')
    assert.equal(s.state[0].actual_pos, 0)
  })
})
