'use client'
// components/copier/ConfirmSheet.tsx
// The "are you sure?" sheet used before every action that changes money or
// copying. Always shows exactly what will happen; Cancel is the easy button.

export interface ConfirmRequest {
  title: string
  lines: string[]
  okLabel: string
  danger?: boolean
  onOk: () => void
}

export function ConfirmSheet({ req, onClose }: { req: ConfirmRequest | null; onClose: () => void }) {
  if (!req) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-t-2xl bg-zinc-900 border-t border-zinc-700 p-4 pb-8 space-y-3">
        <h3 className="text-sm font-semibold text-zinc-100">{req.title}</h3>
        <div data-testid="confirm-text" className="text-xs text-zinc-300 space-y-1 max-h-[50vh] overflow-y-auto">
          {req.lines.map((l, i) => <p key={i}>{l}</p>)}
        </div>
        <div className="flex gap-2 pt-1">
          <button
            data-testid="confirm-cancel"
            onClick={onClose}
            className="flex-1 min-h-[44px] rounded-lg bg-zinc-800 text-zinc-200 text-sm font-medium active:bg-zinc-700"
          >
            Cancel
          </button>
          <button
            data-testid="confirm-ok"
            onClick={() => { const ok = req.onOk; onClose(); ok() }}
            className={`flex-1 min-h-[44px] rounded-lg text-sm font-semibold ${req.danger ? 'bg-red-600 text-white active:bg-red-700' : 'bg-emerald-600 text-white active:bg-emerald-700'}`}
          >
            {req.okLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
