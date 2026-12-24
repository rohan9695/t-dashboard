// lib/copier/route-guard.ts
// Shared by every /api/copier/* route: 404 unless the copier flag is on, and a
// Supabase failure becomes a 502 with its message — never a silent empty 200.
import { NextRequest, NextResponse } from 'next/server'
import { copierEnabled, COPIER_COOKIE } from '@/lib/copier/flag'

export function copierOff(req: NextRequest): NextResponse | null {
  return copierEnabled(req.cookies.get(COPIER_COOKIE)?.value) ? null : new NextResponse('Not Found', { status: 404 })
}

export function storeFailure(e: unknown): NextResponse {
  return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
}

export async function jsonBody(req: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json()
    return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : null
  } catch {
    return null
  }
}
