// PUT /api/copier/config  { version, config }
// Saves the whole copier config at once. Refused (400) if it breaks a rule,
// and refused (409) if someone saved since `version` was read, so an old open
// page can never silently undo a newer change.
import { NextRequest, NextResponse } from 'next/server'
import { validateConfig, normalizeConfig, type CopierConfig } from '@/lib/copier/logic'
import { saveConfig } from '@/lib/copier/store'
import { copierOff, storeFailure, jsonBody } from '@/lib/copier/route-guard'

export async function PUT(req: NextRequest) {
  const off = copierOff(req)
  if (off) return off
  const body = await jsonBody(req)
  if (!body || typeof body.version !== 'number' || !Number.isInteger(body.version) || body.version < 0) {
    return NextResponse.json({ errors: ['version (a whole number) is required'] }, { status: 400 })
  }
  const errors = validateConfig(body.config)
  if (errors.length) return NextResponse.json({ errors }, { status: 400 })
  try {
    const version = await saveConfig(body.version, normalizeConfig(body.config as CopierConfig))
    if (version === null) return NextResponse.json({ error: 'config changed elsewhere, reload' }, { status: 409 })
    return NextResponse.json({ version })
  } catch (e) {
    return storeFailure(e)
  }
}
