// components/copier/labels.ts
// "PA …0007". The plain last-four shortId is ambiguous across 100 accounts
// (PAAPEX…0001 and APEX…0001 both read "…0001"), which is not acceptable on a
// screen with flatten buttons, so the copier tab always shows the prefix too.
// The real-money account shows its known number instead of its last four,
// because that number is how the trader recognises it.
import { groupOf, shortId, PINNED_ACCOUNT } from '@/lib/account-groups'
import { isRealMoney } from '@/lib/copier/logic'

export function accountLabel(id: string): string {
  if (isRealMoney(id, PINNED_ACCOUNT)) return `${groupOf(id).key} …${PINNED_ACCOUNT}`
  return `${groupOf(id).key} ${shortId(id)}`
}
