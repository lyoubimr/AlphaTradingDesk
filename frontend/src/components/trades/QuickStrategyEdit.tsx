// Inline strategy editor for a trade row (journal list).
// Desktop: floating panel anchored to the pencil (opens above/below depending on free space).
// Phone (< 640px): bottom sheet. In both cases the strategy list scrolls inside a bounded panel,
// header + Save/Cancel stay visible.
// Saving calls PUT /trades/{id} with strategy_ids; on closed trades the backend re-balances
// the win-rate counters of the strategies.

import { useEffect, useState } from 'react'
import { Check, Loader2, Pencil, X } from 'lucide-react'
import { tradesApi } from '../../lib/api'
import { cn } from '../../lib/cn'
import { StrategyPicker } from './StrategyPicker'
import type { Strategy } from '../../types/api'

interface Props {
  tradeId: number
  value: number[]
  strategies: Strategy[]
  onSaved: (strategyIds: number[], primaryId: number | null) => void
}

const PANEL_WIDTH = 320
const MARGIN = 8
const MAX_PANEL_HEIGHT = 440

type Placement =
  | { mode: 'sheet' }
  | { mode: 'popover'; left: number; top?: number; bottom?: number; maxHeight: number }

export function QuickStrategyEdit({ tradeId, value, strategies, onSaved }: Props) {
  const [placement, setPlacement] = useState<Placement | null>(null)
  const [ids, setIds]       = useState<number[]>(value)
  const [saving, setSaving] = useState(false)
  const [err, setErr]       = useState<string | null>(null)

  const open = placement !== null
  const close = () => { setPlacement(null); setErr(null) }

  // Lock page scroll behind the panel so touch scrolling stays inside the strategy list
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open])

  function toggle(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation()
    if (open) { close(); return }
    setIds(value)
    if (window.innerWidth < 640) { setPlacement({ mode: 'sheet' }); return }

    const r = e.currentTarget.getBoundingClientRect()
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - PANEL_WIDTH - MARGIN))
    const below = window.innerHeight - r.bottom - MARGIN * 2
    const above = r.top - MARGIN * 2
    if (below >= Math.min(MAX_PANEL_HEIGHT, 260) || below >= above) {
      setPlacement({ mode: 'popover', left, top: r.bottom + 6, maxHeight: Math.min(MAX_PANEL_HEIGHT, below) })
    } else {
      setPlacement({
        mode: 'popover', left,
        bottom: window.innerHeight - r.top + 6,
        maxHeight: Math.min(MAX_PANEL_HEIGHT, above),
      })
    }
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

  const isSheet = placement?.mode === 'sheet'

  return (
    <>
      <button type="button" onClick={toggle} title="Edit strategies" aria-label="Edit strategies"
        className="inline-flex items-center justify-center w-7 h-7 sm:w-5 sm:h-5 rounded text-slate-500 sm:text-slate-600 hover:text-brand-300 hover:bg-surface-700 transition-colors">
        <Pencil size={11} />
      </button>
      {placement && (
        <>
          <div
            className={cn('fixed inset-0 z-40', isSheet && 'bg-black/60')}
            onClick={(e) => { e.stopPropagation(); close() }}
          />
          <div
            style={
              placement.mode === 'popover'
                ? { top: placement.top, bottom: placement.bottom, left: placement.left,
                    width: PANEL_WIDTH, maxHeight: placement.maxHeight }
                : undefined
            }
            onClick={(e) => e.stopPropagation()}
            className={cn(
              'fixed z-50 flex flex-col bg-surface-800 border border-surface-600 shadow-2xl',
              isSheet
                ? 'inset-x-0 bottom-0 max-h-[80vh] rounded-t-2xl pb-[env(safe-area-inset-bottom)]'
                : 'rounded-xl',
            )}
          >
            <div className="flex items-center justify-between px-3 pt-3 pb-2 shrink-0">
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">Strategies</p>
              {isSheet && (
                <button type="button" onClick={close} aria-label="Close" className="p-1 text-slate-500 hover:text-slate-300">
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 pb-2">
              <StrategyPicker strategies={strategies} value={ids} onChange={setIds} />
            </div>
            {err && <p className="px-3 pb-2 text-[11px] text-red-400 shrink-0">{err}</p>}
            <div className="flex gap-2 p-3 border-t border-surface-700 shrink-0">
              <button type="button" onClick={close}
                className="flex-1 flex items-center justify-center gap-1 py-2 rounded-lg border border-surface-600 text-xs text-slate-400 hover:text-slate-200">
                <X size={11} /> Cancel
              </button>
              <button type="button" onClick={() => void save()} disabled={saving}
                className="flex-1 flex items-center justify-center gap-1 py-2 rounded-lg bg-brand-600/20 border border-brand-500/50 text-xs text-brand-300 hover:bg-brand-600/30 disabled:opacity-40">
                {saving ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />} Save
              </button>
            </div>
          </div>
        </>
      )}
    </>
  )
}
