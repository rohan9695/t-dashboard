// POST /api/copier/alerts  { ids }  — mark alerts read (empty list = all unread).
import { NextRequest, NextResponse } from 'next/server'
import { markAlertsRead } from '@/lib/copier/store'
import { copierOff, storeFailure, jsonBody } from '@/lib/copier/route-guard'

export async function POST(req: NextRequest) {
  const off = copierOff(req)
  if (off) return off
  const body = await jsonBody(req)
  const ids = body?.ids
  if (!Array.isArray(ids) || !ids.every((x) => typeof x === 'number' && Number.isInteger(x))) {
    return NextResponse.json({ error: 'ids must be a list of alert ids' }, { status: 400 })
  }
  try {
    return NextResponse.json({ read: await markAlertsRead(ids as number[]) })
  } catch (e) {
    return storeFailure(e)
  }
}
