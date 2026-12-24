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
      await tid(page, 'max-APEXB2').fill('0')
      await tid(page, 'max-APEXB2').press('Enter')
      await until('error shown', async () => (await tid(page, 'config-errors').textContent())?.includes('max qty 0 must be 1-100'))
      assert.equal((await storedConfig()).version, 1)
    } finally { await context.close() }
  })

  test('multiplier_change_saves', async () => {
    await seedAccounts(['APEXA1', 'APEXB2'])
    await putConfig(0, { groups: [grp('g1', 'APEXA1', [m('APEXB2')])], skipFlattenAll: [] })
    const { context, page } = await openCopier()
    try {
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
      await tid(page, 'mult-APEXB2').selectOption('2')
      await until('not applied', async () => (await tid(page, 'config-status').textContent())?.includes('Not applied'), { timeout: 20_000 })
    } finally { await context.close() }
  })
})
