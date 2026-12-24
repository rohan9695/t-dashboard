// GET /api/copier/state — everything the Copier tab shows, in one read.
import { NextRequest, NextResponse } from 'next/server'
import { readState } from '@/lib/copier/store'
import { copierOff, storeFailure } from '@/lib/copier/route-guard'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const off = copierOff(req)
  if (off) return off
  try {
    return NextResponse.json(await readState())
  } catch (e) {
    return storeFailure(e)
  }
}
