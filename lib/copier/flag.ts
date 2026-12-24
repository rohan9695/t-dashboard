// lib/copier/flag.ts
// The copier tab's feature flag. Off in production: COPIER_ENABLED is never set
// on a deployed host, so /copier and /api/copier/* 404 and the main page shows
// no Copier button.
//
// The cookie override exists so the sandbox and its tests can reach the tab. It
// is honoured ONLY when SANDBOX_MODE=1, which only test/run.mjs (and a local
// dev box) ever sets — never a deploy. Same double gate as
// app/api/auth/sandbox-login.

export const COPIER_COOKIE = 'td_copier_sandbox'

export function copierEnabled(cookieValue: string | undefined): boolean {
  if (process.env.COPIER_ENABLED === '1') return true
  return process.env.SANDBOX_MODE === '1' && cookieValue === '1'
}
