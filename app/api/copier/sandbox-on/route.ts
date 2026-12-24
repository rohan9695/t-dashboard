// app/api/copier/sandbox-on/route.ts
// Turns the copier tab on for THIS browser in the local sandbox, so it can be
// clicked through on a phone. Double-gated exactly like
// app/api/auth/sandbox-login: SANDBOX_MODE=1 must be set (never on a deploy)
// AND the caller must be on a loopback or private address. Anything else 404s.
import { NextRequest, NextResponse } from 'next/server'
import { COPIER_COOKIE } from '@/lib/copier/flag'

function isPrivateAddress(ip: string): boolean {
  const addr = ip.replace(/^::ffff:/, '').trim()
  if (addr === '::1' || addr === 'localhost') return true
  const m = addr.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  if (a === 127) return true
  if (a === 10) return true
  if (a === 192 && b === 168) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 169 && b === 254) return true
  return false
}

const notFound = () => new NextResponse('Not Found', { status: 404 })

export async function GET(req: NextRequest) {
  if (process.env.SANDBOX_MODE !== '1') return notFound()
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (!isPrivateAddress(forwarded || '127.0.0.1')) return notFound()

  // Relative on purpose: `req.url` reads http://localhost:3100 under
  // `next start`, which would send a phone to itself.
  const res = new NextResponse(null, { status: 307, headers: { Location: '/copier' } })
  res.cookies.set(COPIER_COOKIE, '1', { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 })
  return res
}
