// test/unit/copier-logic.test.mjs
// Pure rules behind the /copier tab. Error strings match the phase 1 C#
// ConfigValidator (nt8/copier/core/Config.cs) so the tab and the addon refuse
// the same configs with the same words.
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { groupOf, PINNED_ACCOUNT } from '../../lib/account-groups.ts'
import {
  validateConfig, normalizeConfig, flattenTargets, shownStatus, groupsFollowing,
  isRealMoney, sameAccount, EMPTY_CONFIG, COMMAND_KINDS, NOT_APPLIED_AFTER_MS,
} from '../../lib/copier/logic.ts'

const m = (account, o = {}) => ({ account, multiplier: 1, maxQty: 10, enabled: true, ...o })
const g = (id, leader, followers, o = {}) => ({ id, name: id, leader, enabled: true, mode: 'off', followers, ...o })
const cfg = (groups, skipFlattenAll = []) => ({ groups, skipFlattenAll })
const isPA = (id) => groupOf(id).key === 'PA'

describe('validateConfig', () => {
  test('valid_two_groups_sharing_a_follower', () => {
    assert.deepEqual(validateConfig(cfg([g('g1', 'A', [m('B'), m('C')]), g('g2', 'B', [m('C')])])), [])
    assert.deepEqual(validateConfig(EMPTY_CONFIG), [])
  })

  test('validate_self_follow', () => {
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('A')])])).includes('A cannot follow itself in group g1'))
    // case-insensitive, like C# Acct.Cmp
    assert.ok(validateConfig(cfg([g('g1', 'A', [m(' a ')])])).includes('a cannot follow itself in group g1'))
  })

  test('validate_case_insensitive_duplicates', () => {
    const errs = validateConfig(cfg([g('g1', 'L', [m('apex1'), m(' APEX1 ')])]))
    assert.ok(errs.includes('APEX1 is in group g1 twice'), errs.join(' | '))
  })

  test('validate_multiplier_bounds', () => {
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { multiplier: 0 })])])).includes('B multiplier 0 must be 1-10'))
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { multiplier: 11 })])])).includes('B multiplier 11 must be 1-10'))
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { multiplier: 2.5 })])])).includes('B multiplier 2.5 must be a whole number'))
  })

  test('validate_maxqty_bounds', () => {
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { maxQty: 0 })])])).includes('B max qty 0 must be 1-100'))
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { maxQty: 101 })])])).includes('B max qty 101 must be 1-100'))
  })

  test('validate_two_enabled_groups_same_leader', () => {
    const two = [g('g1', 'A', [m('B')]), g('g2', 'A', [m('C')])]
    assert.ok(validateConfig(cfg(two)).includes('A leads more than one enabled group (g1, g2)'))
    two[1].enabled = false
    assert.deepEqual(validateConfig(cfg(two)), [])
  })

  test('validate_bad_mode_and_shape', () => {
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B')], { mode: 'turbo' })])).includes('group g1 mode must be off, shadow or live'))
    assert.deepEqual(validateConfig(null), ['config is empty'])
    assert.deepEqual(validateConfig({ groups: 'x' }), ['config is empty'])
  })

  test('validate_duplicate_group_id_and_missing_leader', () => {
    const errs = validateConfig(cfg([g('g1', 'A', []), g('g1', 'B', []), g('g2', '', [])]))
    assert.ok(errs.includes('group id g1 is used twice'), errs.join(' | '))
    assert.ok(errs.includes('group g2 has no leader'), errs.join(' | '))
  })

  test('validate_limits', () => {
    const many = Array.from({ length: 21 }, (_, i) => g(`g${i}`, `L${i}`, []))
    assert.ok(validateConfig(cfg(many)).includes('too many groups (max 20)'))
    const big = Array.from({ length: 101 }, (_, i) => m(`F${i}`))
    assert.ok(validateConfig(cfg([g('g1', 'A', big)])).includes('group g1 has more than 100 followers'))
    assert.ok(validateConfig(cfg([g('g1', 'A', [], { name: 'x'.repeat(41) })])).includes('group g1 name is longer than 40 characters'))
  })

  test('validate_enabled_must_be_boolean', () => {
    // "false" as text would read as on if coerced — refuse it instead.
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B')], { enabled: 'false' })])).includes('group g1 enabled must be true or false'))
    assert.ok(validateConfig(cfg([g('g1', 'A', [m('B', { enabled: 1 })])])).includes('B enabled must be true or false'))
  })

  test('normalize_keeps_only_known_fields', () => {
    const raw = cfg([{ ...g('g1', 'A', [{ ...m('B'), junk: 1 }]), extra: 'x' }])
    const n = normalizeConfig(raw)
    assert.deepEqual(Object.keys(n.groups[0]).sort(), ['enabled', 'followers', 'id', 'leader', 'mode', 'name'])
    assert.deepEqual(Object.keys(n.groups[0].followers[0]).sort(), ['account', 'enabled', 'maxQty', 'multiplier'])
  })

  test('normalize_trims', () => {
    const n = normalizeConfig(cfg([g('g1', ' A ', [m(' B ')], { name: ' One ' })], [' C ']))
    assert.equal(n.groups[0].leader, 'A')
    assert.equal(n.groups[0].followers[0].account, 'B')
    assert.equal(n.groups[0].name, 'One')
    assert.deepEqual(n.skipFlattenAll, ['C'])
  })
})

describe('flattenTargets', () => {
  test('flatten_all_enabled_groups_minus_skip', () => {
    const c = cfg([g('g1', 'A', [m('B'), m('C')]), g('g2', 'D', [m('E')], { enabled: false })], ['C'])
    assert.deepEqual(flattenTargets('FlattenAll', c, [], isPA), { close: ['A', 'B'], skipped: ['C'] })
  })

  test('flatten_all_dedupes_shared_follower', () => {
    const c = cfg([g('g1', 'A', [m('B'), m('C')]), g('g2', 'B', [m('c')])])
    assert.deepEqual(flattenTargets('FlattenAll', c, [], isPA), { close: ['A', 'B', 'C'], skipped: [] })
  })

  test('flatten_pa_uses_live_accounts', () => {
    const c = cfg([], ['PAAPEX2'])
    assert.deepEqual(flattenTargets('FlattenPA', c, ['PAAPEX1', 'PAAPEX2', 'APEX3'], isPA), { close: ['PAAPEX1'], skipped: ['PAAPEX2'] })
  })
})

describe('shownStatus', () => {
  test('shown_status_not_applied_after_10s', () => {
    const t = Date.parse('2026-12-24T10:00:00Z')
    const created_at = new Date(t).toISOString()
    assert.equal(NOT_APPLIED_AFTER_MS, 10_000)
    assert.equal(shownStatus({ status: 'pending', created_at }, t + 9_999), 'pending')
    assert.equal(shownStatus({ status: 'pending', created_at }, t + 10_000), 'not applied')
    for (const s of ['applied', 'rejected', 'expired']) {
      assert.equal(shownStatus({ status: s, created_at }, t + 999_999), s)
    }
  })
})

describe('helpers', () => {
  test('groups_following_only_enabled', () => {
    const c = cfg([g('g1', 'A', [m('C')]), g('g2', 'B', [m('C')], { enabled: false })])
    assert.deepEqual(groupsFollowing(c, 'c').map((x) => x.id), ['g1'])
  })

  test('real_money_match', () => {
    assert.equal(isRealMoney('APEX-2330283-x', PINNED_ACCOUNT), true)
    assert.equal(isRealMoney('APEX1', PINNED_ACCOUNT), false)
  })

  test('same_account_and_kinds', () => {
    assert.equal(sameAccount(' apex1', 'APEX1 '), true)
    assert.equal(sameAccount('', 'A'), false)
    assert.deepEqual([...COMMAND_KINDS], ['ArmGroup', 'DisarmGroup', 'DisarmAll', 'ArmFollower', 'DisarmFollower', 'Flatten', 'FlattenAll', 'FlattenPA'])
  })
})
