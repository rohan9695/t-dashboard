// test/integration/copier-gate.test.mjs
// The regression gate for "the current dashboard is untouched": with the
// copier flag off, /copier and every /api/copier/* route 404 and the main page
// carries no Copier button. The sandbox cookie (honoured only because the
// sandbox sets SANDBOX_MODE=1) turns it on, which is how every other copier
// test reaches the tab.
import { test, describe, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { signSession } from '../browser.mjs'
import { APP, API_KEY, resetAll } from '../helpers.mjs'

const SECRET = process.env.TEST_JWT_SECRET ?? 'test-service-key'
beforeEach(resetAll)

async function headers({ flag = false, json = false } = {}) {
  const cookies = [`td_session=${await signSession(SECRET)}`]
  if (flag) cookies.push('td_copier_sandbox=1')
  const h = { Cookie: cookies.join('; '), 'X-Api-Key': API_KEY }
  if (json) h['Content-Type'] = 'application/json'
  return h
}

async function copierRequests(flag) {
  const h = await headers({ flag, json: true })
  return Promise.all([
    fetch(`${APP}/api/copier/state`, { headers: h }),
    fetch(`${APP}/api/copier/command`, { method: 'POST', headers: h, body: JSON.stringify({ kind: 'DisarmAll' }) }),
    fetch(`${APP}/api/copier/config`, { method: 'PUT', headers: h, body: JSON.stringify({ version: 0, config: { groups: [], skipFlattenAll: [] } }) }),
    fetch(`${APP}/api/copier/alerts`, { method: 'POST', headers: h, body: JSON.stringify({ ids: [] }) }),
  ])
}

describe('copier flag gate', () => {
  test('flag_off_page_404', async () => {
    const r = await fetch(`${APP}/copier`, { headers: await headers() })
    assert.equal(r.status, 404)
  })

  test('flag_off_api_404', async () => {
    for (const r of await copierRequests(false)) assert.equal(r.status, 404, r.url)
  })

  test('flag_off_main_page_has_no_copier_link', async () => {
    // The dashboard renders behind the Face ID gate on the client, so the link
    // lives in the RSC payload rather than in plain HTML: check for the path
    // anywhere in the response, which is the stricter test.
    const html = await (await fetch(APP, { headers: await headers() })).text()
    assert.ok(!html.includes('/copier'), 'main page must not mention /copier with the flag off')
  })

  test('flag_on_main_page_has_copier_button', async () => {
    const html = await (await fetch(APP, { headers: await headers({ flag: true }) })).text()
    assert.ok(html.includes('/copier'), 'expected the Copier button')
    assert.ok(html.includes('Copier →'), 'expected the button label')
  })

  test('sandbox_cookie_turns_it_on', async () => {
    const r = await fetch(`${APP}/copier`, { headers: await headers({ flag: true }) })
    assert.equal(r.status, 200)
    assert.ok((await r.text()).includes('Copier'))
  })

  test('sandbox_on_route_sets_cookie', async () => {
    const r = await fetch(`${APP}/api/copier/sandbox-on`, { headers: await headers(), redirect: 'manual' })
    assert.ok([302, 303, 307, 308].includes(r.status), `status ${r.status}`)
    assert.match(r.headers.get('set-cookie') ?? '', /td_copier_sandbox=1/)
    assert.match(r.headers.get('location') ?? '', /\/copier$/)
  })

  test('sandbox_links_stay_on_the_address_used', async () => {
    // A phone opens http://<PC address>:3100/... — the redirect must keep it
    // there. An absolute "http://localhost:3100" sends the phone to itself, and
    // sends a PC browser to a host that doesn't carry the cookie just set.
    for (const [path, to] of [['/api/auth/sandbox-login', '/'], ['/api/copier/sandbox-on', '/copier']]) {
      // Logged in, as the phone is by its second link.
      const r = await fetch(`${APP}${path}`, { headers: { ...(await headers()), Host: '10.0.0.54:3100' }, redirect: 'manual' })
      assert.equal(r.headers.get('location'), to, path)
    }
  })
})
