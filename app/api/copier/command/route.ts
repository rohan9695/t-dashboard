// POST /api/copier/command  { kind, groupId?, account? }
// Queues one command for the NT8 copier. The addon applies or refuses it and
// writes the result back; the tab shows "not applied" if nobody answers.
import { NextRequest, NextResponse } from 'next/server'
import { COMMAND_KINDS, type CommandKind } from '@/lib/copier/logic'
import { insertCommand } from '@/lib/copier/store'
import { copierOff, storeFailure, jsonBody } from '@/lib/copier/route-guard'

const NEEDS_GROUP: readonly string[] = ['ArmGroup', 'DisarmGroup', 'ArmFollower', 'DisarmFollower']
const NEEDS_ACCOUNT: readonly string[] = ['ArmFollower', 'DisarmFollower', 'Flatten']

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null)

export async function POST(req: NextRequest) {
  const off = copierOff(req)
  if (off) return off
  const body = await jsonBody(req)
  const kind = body?.kind
  if (typeof kind !== 'string' || !(COMMAND_KINDS as readonly string[]).includes(kind)) {
    return NextResponse.json({ error: 'unknown command kind' }, { status: 400 })
  }
  const groupId = text(body?.groupId)
  const account = text(body?.account)
  if (NEEDS_GROUP.includes(kind) && !groupId) return NextResponse.json({ error: `${kind} needs a group` }, { status: 400 })
  if (NEEDS_ACCOUNT.includes(kind) && !account) return NextResponse.json({ error: `${kind} needs an account` }, { status: 400 })
  try {
    return NextResponse.json({ id: await insertCommand(kind as CommandKind, groupId, account) })
  } catch (e) {
    return storeFailure(e)
  }
}
