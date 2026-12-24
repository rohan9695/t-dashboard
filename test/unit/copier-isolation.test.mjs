// test/unit/copier-isolation.test.mjs
// The rule the copier branch is held to: it adds new files and touches only an
// allowlist of existing ones, so the current dashboard can't change by accident.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outsideAllowlist } from '../../scripts/check-copier-isolation.mjs'

test('flags_files_outside_the_allowlist', () => {
  assert.deepEqual(outsideAllowlist(['components/AccountsGrid.tsx', 'middleware.ts']), ['components/AccountsGrid.tsx', 'middleware.ts'])
})

test('allows_the_copier_allowlist', () => {
  assert.deepEqual(outsideAllowlist([
    'nt8/copier/core/Engine.cs', 'test/mocks/supabase.mjs', 'app/page.tsx',
    'docs/superpowers/specs/2026-12-23-trade-copier-design.md',
    '.github/workflows/copier.yml', '.github/workflows/copier-isolation.yml',
  ]), [])
})
