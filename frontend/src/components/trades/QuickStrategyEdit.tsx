// Inline strategy editor for a trade row (journal list).
// Opens a small floating panel; saving calls PUT /trades/{id} with strategy_ids.
// On closed trades the backend re-balances the win-rate counters of the strategies.

import { useState } from 'react'
import { Check, Loader2, Pencil, X } from 'lucide-react'
import { tradesApi } from '../../lib/api'
import { StrategyPicker } from './StrategyPicker'
import type { Strategy } from '../../types/api'

interface Props {
  tradeId: number
  value: number[]
  strategies: Strategy[]
  onSaved: (strategyIds: number[], primaryId: number | null) => void
}

export function QuickStrategyEdit({ tradeId, value, strategies, onSaved }: Props) {
  const [pos, setPos]       = useState<{ top: number; left: number } | null>(null)
  const [ids, setIds]       = useState<number[]>(value)
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState<string | null>(null)

  const open = pos !== null
  const close = () => { setPos(null); setErr(null) }

  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation()
    if (open) { close(); return }
    const r = e.currentTarget.getBoundingClientRect()
    const width = 288
    setIds(value)
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) })
  }

  async function save() {
    setSaving(true); setErr(null)
    try {
      const updated = await tradesApi.update(tradeId, { strategy_ids: ids })
      onSaved(updated.strategy_ids ?? [], updated.strategy_id)
      close()
    } catch (e: unknown) {
      setErr((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button type="button" onClick={toggle} title="Edit strategies"
        className="inline-flex items-center justify-center w-5 h-5 rounded text-slate-600 hover:text-brand-300 hover:bg-surface-700 transition-colors">
        <Pencil size={10} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={(e) => { e.stopPropagation(); close() }} />
          <div
            style={{ top: pos.top, left: pos.left }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-72 bg-surface-800 border border-surface-600 rounded-xl shadow-2xl p-3 space-y-3"
          >
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Strategies</p>
            <StrategyPicker strategies={strategies} value={ids} onChange={setIds} />
            {err && <p className="text-[11px] text-red-400">{err}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={close}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg border border-surface-600 text-xs text-slate-400 hover:text-slate-200">
                <X size={11} /> Cancel
              </button>
              <button type="button" onClick={() => void save()} disabled={saving}
                className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-brand-600/20 border border-brand-500/50 text-xs text-brand-300 hover:bg-brand-600/30 disabled:opacity-40">
                {saving ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Save
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}
