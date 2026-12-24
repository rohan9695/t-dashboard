// scripts/check-copier-isolation.mjs
// Holds the copier work to the user's rule (2026-12-24): "make sure current
// workflow is unaffected, whatever you do create new". A copier branch may add
// any new file, but may modify or delete only the existing files listed here.
//
//   node scripts/check-copier-isolation.mjs origin/main
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ALLOWED_EXACT = new Set([
  'app/page.tsx',                          // the flag-gated "Copier →" button only (user asked 2026-12-24)
  'app/api/auth/sandbox-login/route.ts',   // sandbox-only redirect fix so a phone can open it (user approved 2026-12-24)
  'test/mocks/supabase.mjs',               // one delegate line to test/mocks/copier.mjs
  '.github/workflows/copier.yml',
  '.github/workflows/copier-isolation.yml',
])
const ALLOWED_PREFIXES = ['docs/superpowers/', 'nt8/copier/']

export function outsideAllowlist(files) {
  return files.filter((f) => !ALLOWED_EXACT.has(f) && !ALLOWED_PREFIXES.some((p) => f.startsWith(p)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const base = process.argv[2]
  if (!base) { console.error('usage: node scripts/check-copier-isolation.mjs <baseRef>'); process.exit(2) }
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=MDR', `${base}...HEAD`], { encoding: 'utf8' })
  const files = out.split('\n').map((s) => s.trim()).filter(Boolean)
  const bad = outsideAllowlist(files)
  if (bad.length) {
    console.error('copier isolation: these existing files were changed but are not on the allowlist:')
    for (const f of bad) console.error(`  ${f}`)
    process.exit(1)
  }
  console.log(`ok: ${files.length} existing file(s) changed, all inside the copier allowlist`)
}
