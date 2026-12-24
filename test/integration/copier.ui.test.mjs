// test/integration/copier.ui.test.mjs
// The /copier tab on an iPhone-sized page, against the mock database and its
// fake addon. Skips when no Chromium is available.
import { test, describe, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { findBrowser, openDashboard, until } from '../browser.mjs'
import { account, resetAll, seed, APP, DB, API_KEY } from '../helpers.mjs'

const SECRET = process.env.TEST_JWT_SECRET ?? 'test-service-key'
const found = findBrowser()
let browser = null

before(async () => { if (found) browser = await chromium.launch(found) })
after(async () => { if (browser) await browser.close() })
beforeEach(resetAll)

const skip = found ? false : 'no Chromium found (install Chrome, or set PLAYWRIGHT_BROWSERS_PATH)'

const H = { 'X-Api-Key': API_KEY, Cookie: 'td_copier_sandbox=1', 'Content-Type': 'application/json' }
const putConfig = (version, config) =>
  fetch(`${APP}/api/copier/config`, { method: 'PUT', headers: H, body: JSON.stringify({ version, config }) })
const storedConfig = () => fetch(`${DB}/__copier/config`).then((r) => r.json())
const seedCopier = (body) => fetch(`${DB}/__copier/seed`, { method: 'POST', body: JSON.stringify(body) })
const addon = (mode) => fetch(`${DB}/__copier/addon?mode=${mode}`)
const m = (account, o = {}) => ({ account, multiplier: 1, maxQty: 10, enabled: true, ...o })
const grp = (id, leader, followers, o = {}) => ({ id, name: id, leader, enabled: true, mode: 'off', followers, ...o })

const tid = (page, id) => page.locator(`[data-testid="${id}"]`)

async function openCopier() {
  const { context, page, consoleErrors } = await openDashboard(browser, { appUrl: APP, secret: SECRET })
  await context.addCookies([{ name: 'td_copier_sandbox', value: '1', domain: new URL(APP).hostname, path: '/' }])
  await page.goto(`${APP}/copier`, { waitUntil: 'domcontentloaded' })
  await until('copier tab to load', async () => (await tid(page, 'copier-tab').count()) > 0 && (await tid(page, 'copier-loading').count()) === 0)
  return { context, page, consoleErrors }
}

/** Row settings (size, max, skip, remove) live behind the row's ⋯ button. */
async function openRow(page, acct) {
  if ((await tid(page, `max-${acct}`).count()) === 0) await tid(page, `more-${acct}`).click()
}

async function seedAccounts(ids) {
  for (const id of ids) await seed(account(id, 50000))
}

describe('copier tab: groups and followers', { skip }, () => {
  test('create_group_and_add_followers', async () => {
    await seedAccounts(['APEXA1', 'APEXB2', 'APEXC3'])
    const { context, page, consoleErrors } = await openCopier()
    try {
      await tid(page, 'new-group').click()
      await tid(page, 'new-group-leader').selectOption('APEXA1')
      await tid(page, 'create-group').click()
      await until('group tab', async () => (await page.locator('[data-testid^="group-tab-"]').count()) === 1)

      await tid(page, 'add-accounts').click()
      await tid(page, 'add-item-APEXB2').check()
      await tid(page, 'add-item-APEXC3').check()
      await tid(page, 'add-confirm').click()

      await until('follower rows', async () =>
        (await tid(page, 'follower-row-APEXB2').count()) === 1 && (await tid(page, 'follower-row-APEXC3').count()) === 1)
      await until('fake addon to apply', async () => (await tid(page, 'config-status').textContent())?.includes('Applied'))

      const stored = await storedConfig()
      assert.equal(stored.config.groups[0].leader, 'APEXA1')
      assert.deepEqual(stored.config.groups[0].followers.map((f) => f.account), ['APEXB2', 'APEXC3'])
      assert.equal(stored.config.groups[0].enabled, false, 'a new group starts off')
      assert.deepEqual(consoleErrors, [])
    } finally { await context.close() }
  })

  test('hundred_accounts_select_all_pa', async () => {
    const pa = Array.from({ length: 60 }, (_, i) => `PAAPEX${String(i).padStart(4, '0')}`)
    const apex = Array.from({ length: 40 }, (_, i) => `APEX${String(i).padStart(4, '0')}`)
    await seedAccounts(['LEAD1', ...pa, ...apex])
    await putConfig(0, { groups: [grp('g1', 'LEAD1', [])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'add-accounts').click()
      await tid(page, 'add-chip-PA').click()
      await tid(page, 'add-select-all').click()
      await tid(page, 'add-confirm').click()
      await until('60 follower rows', async () => (await page.locator('[data-testid^="follower-row-"]').count()) === 60)

      // One bulk read per poll tick, never one request per account.
      let reads = 0
      page.on('request', (r) => { if (r.url().includes('/api/copier/state')) reads++ })
      await new Promise((r) => setTimeout(r, 7000))
      assert.ok(reads >= 1 && reads <= 3, `state reads in 7s: ${reads}`)
    } finally { await context.close() }
  })

  test('invalid_maxqty_never_saved', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      await tid(page, 'max-APEXB2').fill('0')
      await tid(page, 'max-APEXB2').press('Enter')
      await until('error shown', async () => (await tid(page, 'config-errors').textContent())?.includes('max qty 0 must be 1-100'))
      assert.equal((await storedConfig()).version, 1)
      // The box must not keep showing a value that was refused.
      await until('box shows the saved value again', async () => (await tid(page, 'max-APEXB2').inputValue()) === '10')
    } finally { await context.close() }
  })

  test('multiplier_change_saves', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      await tid(page, 'mult-APEXB2').selectOption('3')
      await until('saved', async () => (await storedConfig()).config.groups[0].followers[0].multiplier === 3)
    } finally { await context.close() }
  })

  test('remove_follower_holding_warns', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    await seedCopier({ state: [{ account_id: 'APEXB2', armed: true, expected_pos: 2, actual_pos: 2, working_orders: 1 }] })
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      await tid(page, 'remove-APEXB2').click()
      const text = await tid(page, 'confirm-text').textContent()
      assert.ok(text.includes('holds 2'), text)
      assert.ok(text.includes('position stays open'), text)
      await tid(page, 'confirm-ok').click()
      await until('removed', async () => (await storedConfig()).config.groups[0].followers.length === 0)
    } finally { await context.close() }
  })

  test('mode_and_enabled_save', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')], { enabled: false })], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'mode-shadow').click()
      await until('mode saved', async () => (await storedConfig()).config.groups[0].mode === 'shadow')
      await tid(page, 'group-enabled').click()
      await until('enabled saved', async () => (await storedConfig()).config.groups[0].enabled === true)
    } finally { await context.close() }
  })

  test('follower_in_other_group_greyed_but_selectable', async () => {
    await seedAccounts(['APEXA1', 'APEXB2', 'APEXC3'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXC3')]), grp('g2', 'APEXB2', [])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'group-tab-g2').click()
      await tid(page, 'add-accounts').click()
      assert.ok((await tid(page, 'add-row-APEXC3').textContent()).includes('also in g1'))
      await tid(page, 'add-item-APEXC3').check()
      await tid(page, 'add-confirm').click()
      await until('added to g2', async () =>
        (await storedConfig()).config.groups[1].followers.some((f) => f.account === 'APEXC3'))
    } finally { await context.close() }
  })

  test('row_is_compact_until_opened', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2', { multiplier: 2, maxQty: 6 })])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      const row = tid(page, 'follower-row-APEXB2')
      assert.ok((await row.textContent()).includes('×2 · max 6'))
      assert.equal(await tid(page, 'arm-APEXB2').isVisible(), true)
      assert.equal(await tid(page, 'flatten-APEXB2').isVisible(), true)
      assert.equal(await tid(page, 'max-APEXB2').count(), 0, 'settings hidden until ⋯')
      await tid(page, 'more-APEXB2').click()
      assert.equal(await tid(page, 'max-APEXB2').isVisible(), true)
      assert.equal(await tid(page, 'skip-APEXB2').isVisible(), true)
    } finally { await context.close() }
  })

  test('real_money_label', async () => {
    await seedAccounts(['APEXA1', 'APEX2330283X'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEX2330283X')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      assert.equal((await tid(page, 'real-money-APEX2330283X').textContent()).trim(), 'REAL MONEY')
      // The usual last-four label would read "…283X"; the real account must be recognisable.
      assert.ok((await tid(page, 'follower-row-APEX2330283X').textContent()).includes('2330283'))
    } finally { await context.close() }
  })

  test('second_tab_conflict_message', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      // Freeze this page's view at version 1, then save version 2 behind its back.
      const stale = await (await fetch(`${APP}/api/copier/state`, { headers: H })).text()
      await page.route('**/api/copier/state', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: stale }))
      assert.equal((await putConfig(1, { groups: [grp('g1', 'APEXA1', [m('APEXB2', { maxQty: 4 })])], skipFlattenAll: [] })).status, 200)

      await openRow(page, 'APEXB2')
      await tid(page, 'mult-APEXB2').selectOption('2')
      await until('conflict message', async () =>
        (await tid(page, 'config-errors').textContent())?.includes('config changed elsewhere, reload'))
      assert.equal((await storedConfig()).config.groups[0].followers[0].maxQty, 4, 'the newer save must survive')
    } finally { await context.close() }
  })

  test('config_status_not_applied_when_addon_silent', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    await addon('silent')
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      await tid(page, 'mult-APEXB2').selectOption('2')
      await until('not applied', async () => (await tid(page, 'config-status').textContent())?.includes('Not applied'), { timeout: 20_000 })
    } finally { await context.close() }
  })
})

const commandsSent = () => fetch(`${DB}/__copier/commands`).then((r) => r.json())
const confirmText = async (page) => (await tid(page, 'confirm-text').textContent()) ?? ''

describe('copier tab: arm, disarm and flatten', { skip }, () => {
  test('flatten_all_confirm_lists_and_skips', async () => {
    await seedAccounts(['APEXA1', 'APEXB2', 'APEXC3'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2'), m('APEXC3')])], skipFlattenAll: ['APEXC3'] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'flatten-all').click()
      const text = await confirmText(page)
      assert.ok(text.includes('Close these 2 accounts (as of now)'), text)
      assert.ok(text.includes('APEXA1') && text.includes('APEXB2'), text)
      assert.ok(text.includes('Skipping: APEXC3'), text)
      await tid(page, 'confirm-ok').click()
      await until('command applied', async () => {
        const row = page.locator('[data-testid^="cmd-"]').first()
        return (await row.count()) > 0 && (await row.textContent()).includes('applied')
      })
      assert.deepEqual((await commandsSent()).map((c) => c.kind), ['FlattenAll'])
    } finally { await context.close() }
  })

  test('flatten_cancel_sends_nothing', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'flatten-all').click()
      await tid(page, 'confirm-cancel').click()
      await new Promise((r) => setTimeout(r, 500))
      assert.deepEqual(await commandsSent(), [])
    } finally { await context.close() }
  })

  test('flatten_pa_confirm_lists_pa_only', async () => {
    await seedAccounts(['PAAPEX1', 'PAAPEX2', 'APEX3'])
    const { context, page } = await openCopier()
    try {
      await tid(page, 'flatten-pa').click()
      const text = await confirmText(page)
      assert.ok(text.includes('Close these 2 PA accounts (as of now)'), text)
      assert.ok(text.includes('PAAPEX1') && text.includes('PAAPEX2'), text)
      assert.ok(!text.includes('APEX3'), text)
      await tid(page, 'confirm-ok').click()
      await until('sent', async () => (await commandsSent()).some((c) => c.kind === 'FlattenPA'))
    } finally { await context.close() }
  })

  test('pinned_real_money_flatten_button', async () => {
    await seedAccounts(['APEXA1', 'APEX2330283X'])
    const { context, page } = await openCopier()
    try {
      assert.ok((await tid(page, 'flatten-real').textContent()).includes('REAL MONEY'))
      await tid(page, 'flatten-real').click()
      assert.ok((await confirmText(page)).includes('This also disarms it'))
      await tid(page, 'confirm-ok').click()
      await until('sent', async () => {
        const c = (await commandsSent())[0]
        return c && c.kind === 'Flatten' && c.account_id === 'APEX2330283X'
      })
    } finally { await context.close() }
  })

  test('follower_flatten_sends_flatten', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'flatten-APEXB2').click()
      assert.ok((await confirmText(page)).includes("Close APEXB2's position and cancel its orders? This also disarms it."))
      await tid(page, 'confirm-ok').click()
      await until('sent', async () => (await commandsSent()).some((c) => c.kind === 'Flatten' && c.account_id === 'APEXB2'))
    } finally { await context.close() }
  })

  test('arm_real_money_needs_second_confirm', async () => {
    await seedAccounts(['APEXA1', 'APEX2330283X'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEX2330283X')])], skipFlattenAll: [] })
    await seedCopier({ state: [{ account_id: 'APEX2330283X', armed: false, expected_pos: 0, actual_pos: 0 }] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'arm-APEX2330283X').click()
      await tid(page, 'confirm-ok').click()
      await until('second confirm', async () => (await confirmText(page)).includes('REAL MONEY'))
      assert.deepEqual(await commandsSent(), [], 'nothing sent after the first confirm')
      await tid(page, 'confirm-ok').click()
      await until('arm sent', async () => (await commandsSent()).some((c) => c.kind === 'ArmFollower' && c.account_id === 'APEX2330283X' && c.group_id === 'g1'))

      // Turning it off is one tap: no confirm at all.
      await seedCopier({ state: [{ account_id: 'APEX2330283X', armed: true, expected_pos: 0, actual_pos: 0 }] })
      await until('shows Disarm', async () => (await tid(page, 'arm-APEX2330283X').textContent()).includes('Disarm'))
      await tid(page, 'arm-APEX2330283X').click()
      await until('disarm sent', async () => (await commandsSent()).some((c) => c.kind === 'DisarmFollower'))
      assert.equal(await tid(page, 'confirm-text').count(), 0)
    } finally { await context.close() }
  })

  test('arm_group_confirms_and_disarm_group_does_not', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await tid(page, 'arm-group').click()
      await tid(page, 'confirm-ok').click()
      await until('arm group sent', async () => (await commandsSent()).some((c) => c.kind === 'ArmGroup' && c.group_id === 'g1'))
      await tid(page, 'disarm-group').click()
      await until('disarm group sent', async () => (await commandsSent()).some((c) => c.kind === 'DisarmGroup'))
      await tid(page, 'disarm-all').click()
      await until('disarm all sent', async () => (await commandsSent()).some((c) => c.kind === 'DisarmAll'))
      assert.equal(await tid(page, 'confirm-text').count(), 0)
    } finally { await context.close() }
  })

  test('silent_addon_shows_not_applied', async () => {
    await addon('silent')
    const { context, page } = await openCopier()
    try {
      await tid(page, 'disarm-all').click()
      const row = page.locator('[data-testid^="cmd-"]').first()
      await until('pending shown', async () => (await row.count()) > 0 && (await row.textContent()).includes('pending'))
      await until('not applied', async () => (await row.textContent()).includes('not applied'), { timeout: 20_000 })
      assert.ok(!(await row.textContent()).includes(' applied ✓'))
    } finally { await context.close() }
  })

  test('rejected_shows_reason', async () => {
    await addon('reject')
    const { context, page } = await openCopier()
    try {
      await tid(page, 'disarm-all').click()
      const row = page.locator('[data-testid^="cmd-"]').first()
      await until('rejected', async () => (await row.count()) > 0 && (await row.textContent()).includes('rejected'))
      assert.ok((await row.textContent()).includes('sandbox: refused'))
    } finally { await context.close() }
  })

  test('offline_header', async () => {
    await addon('silent')
    await seedCopier({ heartbeat: { id: 1, seen_at: new Date(Date.now() - 5 * 60_000).toISOString(), applied_version: 0 } })
    const { context, page } = await openCopier()
    try {
      assert.ok((await tid(page, 'copier-online').textContent()).startsWith('Copier offline'))
    } finally { await context.close() }
  })

  test('never_connected_header', async () => {
    const { context, page } = await openCopier()
    try {
      assert.equal((await tid(page, 'copier-online').textContent()).trim(), 'Copier never connected')
    } finally { await context.close() }
  })

  test('skip_toggle_default_off_and_saves', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      assert.equal(await tid(page, 'skip-APEXB2').isChecked(), false)
      await tid(page, 'skip-APEXB2').check()
      await until('saved', async () => JSON.stringify((await storedConfig()).config.skipFlattenAll) === '["APEXB2"]')
    } finally { await context.close() }
  })

  test('slow_save_never_flips_back', async () => {
    // A phone's save can take seconds; a 3s refresh landing mid-save must not
    // show the old setting, and must not make the next change look like a conflict.
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
      await openRow(page, 'APEXB2')
      await fetch(`${DB}/__copier/save-delay?ms=4500`)
      await tid(page, 'skip-APEXB2').check()
      for (let t = 0; t < 4000; t += 250) {
        assert.equal(await tid(page, 'skip-APEXB2').isChecked(), true, `flipped back after ${t}ms`)
        await page.waitForTimeout(250)
      }
      await until('saved', async () => (await storedConfig()).version === 2)
      await fetch(`${DB}/__copier/save-delay?ms=0`)
      await tid(page, 'skip-APEXB2').uncheck()
      await until('second change saved', async () => (await storedConfig()).version === 3)
      assert.equal(await tid(page, 'config-errors').count(), 0)
    } finally {
      await fetch(`${DB}/__copier/save-delay?ms=0`)
      await context.close()
    }
  })
})

describe('copier tab: unread alerts', { skip }, () => {
  test('alerts_unread_list_urgent_first', async () => {
    // The urgent one is OLDER, so urgent-first is a real sort, not newest-first by luck.
    await seedCopier({ alerts: [
      { kind: 'left_open', account_id: 'APEXB2', message: 'APEXB2 still open: 2 ES long — all others closed', urgent: true, created_at: new Date(Date.now() - 60_000).toISOString() },
      { kind: 'close_round', message: 'Closed on 5 of 5', urgent: false, created_at: new Date().toISOString() },
    ] })
    const { context, page } = await openCopier()
    try {
      await until('alerts shown', async () => (await tid(page, 'alerts-heading').count()) === 1)
      assert.equal((await tid(page, 'alerts-heading').textContent()).trim(), 'Unread alerts (2)')
      const first = page.locator('[data-testid^="alert-item-"]').first()
      assert.ok((await first.textContent()).includes('still open'), await first.textContent())
    } finally { await context.close() }
  })

  test('alerts_mark_read_and_all', async () => {
    await seedCopier({ alerts: [{ message: 'one' }, { message: 'two' }, { message: 'three' }] })
    const { context, page } = await openCopier()
    try {
      await until('alerts shown', async () => (await tid(page, 'alerts-heading').count()) === 1)
      const firstId = (await page.locator('[data-testid^="alert-item-"]').first().getAttribute('data-testid')).slice('alert-item-'.length)
      await tid(page, `alert-read-${firstId}`).click()
      await until('two left', async () => (await tid(page, 'alerts-heading').textContent())?.includes('(2)'))
      await tid(page, 'alerts-read-all').click()
      await until('list hidden', async () => (await tid(page, 'alerts-heading').count()) === 0)
    } finally { await context.close() }
  })

  test('no_alerts_no_list', async () => {
    const { context, page } = await openCopier()
    try {
      assert.equal(await tid(page, 'alerts-heading').count(), 0)
    } finally { await context.close() }
  })
})

describe('copier flag gate still holds after the whole tab exists', () => {
  test('flag_off_still_404_after_all_tasks', async () => {
    const plain = { 'X-Api-Key': API_KEY, 'Content-Type': 'application/json' }
    for (const [method, path] of [['GET', '/copier'], ['GET', '/api/copier/state'], ['POST', '/api/copier/command'], ['PUT', '/api/copier/config'], ['POST', '/api/copier/alerts']]) {
      const r = await fetch(`${APP}${path}`, { method, headers: plain, body: method === 'GET' ? undefined : '{}' })
      assert.equal(r.status, 404, `${method} ${path}`)
    }
  })
})
