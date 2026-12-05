// Edit modal for CLOSED trades — post-trade corrections.
// Strategies / session / timeframe / confidence / dates / pair / direction / final PnL.
// Only changed fields are sent. PnL, strategy and identity changes are logged
// server-side in trade.edit_history; capital and win-rate stats are re-balanced.

import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Save, SlidersHorizontal, X } from 'lucide-react'
import { instrumentsApi, tradesApi } from '../../lib/api'
import { cn } from '../../lib/cn'
import { StrategyPicker } from './StrategyPicker'
import type { Instrument, Strategy, TradeOut, TradeUpdate } from '../../types/api'

const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']
const SESSIONS = ['Asian', 'London', 'New York', 'Overlap', 'Weekend']

const inputCls = [
  'w-full px-3 py-2 rounded-lg bg-surface-700 border border-surface-600',
  'text-sm text-slate-200 placeholder-slate-600',
  'focus:outline-none focus:border-brand-500/60 focus:ring-1 focus:ring-brand-500/30',
  'transition-colors',
].join(' ')

const toLocalInput = (iso: string | null | undefined) => (iso ? iso.slice(0, 16) : '')
const toApiDate = (local: string) => (local.length === 16 ? `${local}:00` : local)
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x))

function Label({ children }: { children: React.ReactNode }) {
  return <label className="text-xs font-medium text-slate-400">{children}</label>
}

export function EditClosedTradeModal({ trade, strategies, brokerId, onClose, onSuccess }: {
  trade: TradeOut
  strategies: Strategy[]
  brokerId: number | null
  onClose: () => void
  onSuccess: (updated: TradeOut) => void
}) {
  const [strategyIds, setStrategyIds] = useState<number[]>(trade.strategy_ids ?? [])
  const [session, setSession]         = useState(trade.session_tag ?? '')
  const [tf, setTf]                   = useState(trade.analyzed_timeframe ?? '')
  const [conf, setConf]               = useState(trade.confidence_score?.toString() ?? '')
  const [direction, setDirection]     = useState<'LONG' | 'SHORT'>(trade.direction)
  const [instrumentId, setInstrumentId] = useState<number | ''>(trade.instrument_id ?? '')
  const [instruments, setInstruments] = useState<Instrument[]>([])
  const [entryDate, setEntryDate]     = useState(toLocalInput(trade.entry_date))
  const [closedAt, setClosedAt]       = useState(toLocalInput(trade.closed_at))
  const [pnl, setPnl]                 = useState(trade.realized_pnl ?? '')
  const [reason, setReason]           = useState('')
  const [saving, setSaving]           = useState(false)
  const [err, setErr]                 = useState<string | null>(null)

  useEffect(() => {
    if (brokerId == null) return
    instrumentsApi.listByBroker(brokerId).then(setInstruments).catch(() => setInstruments([]))
  }, [brokerId])

  const krakenLocked = trade.pnl_source === 'kraken'
  const oldPnl = trade.realized_pnl != null ? parseFloat(trade.realized_pnl) : 0
  const newPnl = pnl !== '' && !isNaN(Number(pnl)) ? Number(pnl) : null
  const delta  = newPnl != null ? newPnl - oldPnl : 0
  const riskNum = parseFloat(trade.risk_amount)
  const newR   = newPnl != null && riskNum > 0 ? newPnl / riskNum : null
  const pnlChanged = !krakenLocked && newPnl != null && Math.abs(delta) >= 0.005
  const directionChanged = direction !== trade.direction
  const instrumentChanged = instrumentId !== '' && instrumentId !== trade.instrument_id

  async function handleSave() {
    setSaving(true); setErr(null)
    try {
      const payload: TradeUpdate = {}
      if (!sameSet(strategyIds, trade.strategy_ids ?? [])) {
        payload.strategy_ids = strategyIds
        if (strategyIds.length === 0) payload.strategy_id = null
      }
      if (session !== (trade.session_tag ?? '')) payload.session_tag = session || null
      if (tf !== (trade.analyzed_timeframe ?? '')) payload.analyzed_timeframe = tf || null
      if (conf !== (trade.confidence_score?.toString() ?? '')) {
        payload.confidence_score = conf !== '' ? parseInt(conf) : null
      }
      if (directionChanged) payload.direction = direction.toLowerCase() as 'long' | 'short'
      if (instrumentChanged) payload.instrument_id = instrumentId as number
      if (entryDate && entryDate !== toLocalInput(trade.entry_date)) payload.entry_date = toApiDate(entryDate)
      if (closedAt && closedAt !== toLocalInput(trade.closed_at)) payload.closed_at = toApiDate(closedAt)
      if (pnlChanged) payload.realized_pnl = String(newPnl)

      const needsReason = pnlChanged || directionChanged || instrumentChanged
      if (needsReason && reason.trim()) payload.edit_reason = reason.trim()

      if (Object.keys(payload).length === 0) { onClose(); return }
      const updated = await tradesApi.update(trade.id, payload)
      onSuccess(updated)
    } catch (e: unknown) {
      setErr((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md bg-surface-800 rounded-2xl border border-surface-700 shadow-2xl p-4 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto overscroll-contain">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={15} className="text-brand-400" />
            <h2 className="text-sm font-semibold text-slate-200">Edit closed trade — {trade.pair}</h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-300">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1.5">
          <Label>Strategies</Label>
          <StrategyPicker strategies={strategies} value={strategyIds} onChange={setStrategyIds} />
          <p className="text-[10px] text-slate-600">
            Win-rate counters of the added / removed strategies are re-balanced automatically.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label>Session</Label>
          <div className="flex flex-wrap gap-1.5">
            {SESSIONS.map((s) => (
              <button key={s} type="button" onClick={() => setSession(session === s ? '' : s)}
                className={cn(
                  'px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors',
                  session === s
                    ? 'bg-brand-600/25 border-brand-500/50 text-brand-300'
                    : 'bg-surface-700 border-surface-600 text-slate-400 hover:text-slate-200',
                )}>
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>Analysed timeframe</Label>
          <div className="flex flex-wrap gap-1.5">
            {TIMEFRAMES.map((t) => (
              <button key={t} type="button" onClick={() => setTf(tf === t ? '' : t)}
                className={cn(
                  'px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors',
                  tf === t
                    ? 'bg-brand-600/25 border-brand-500/50 text-brand-300'
                    : 'bg-surface-700 border-surface-600 text-slate-400 hover:text-slate-200',
                )}>
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400 flex items-center justify-between">
            <span>Confidence score</span>
            <span className="font-mono font-bold text-sm text-brand-400">{conf !== '' ? `${conf}/10` : '—'}</span>
          </label>
          <input type="range" min="0" max="10" step="1"
            value={conf !== '' ? conf : 5}
            onChange={(e) => setConf(e.target.value)}
            className="w-full accent-brand-500" />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Entry date</Label>
            <input type="datetime-local" value={entryDate} onChange={(e) => setEntryDate(e.target.value)}
              className={cn(inputCls, 'text-xs')} />
          </div>
          <div className="space-y-1.5">
            <Label>Closed at</Label>
            <input type="datetime-local" value={closedAt} onChange={(e) => setClosedAt(e.target.value)}
              className={cn(inputCls, 'text-xs')} />
          </div>
        </div>

        <div className="rounded-lg bg-surface-700/40 border border-surface-600/50 p-3 space-y-3">
          <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
            Pair &amp; direction — typo fix (PnL is not recomputed)
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Instrument</Label>
              <select value={instrumentId} onChange={(e) => setInstrumentId(e.target.value ? Number(e.target.value) : '')}
                className={cn(inputCls, 'text-xs')}>
                {instrumentId === '' && <option value="">{trade.pair}</option>}
                {instruments.map((i) => (
                  <option key={i.id} value={i.id}>{i.symbol}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Direction</Label>
              <div className="flex gap-1.5">
                {(['LONG', 'SHORT'] as const).map((d) => (
                  <button key={d} type="button" onClick={() => setDirection(d)}
                    className={cn(
                      'flex-1 py-2 rounded-lg border text-[11px] font-semibold transition-colors',
                      direction === d
                        ? d === 'LONG'
                          ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                          : 'bg-red-500/20 border-red-500/50 text-red-300'
                        : 'bg-surface-700 border-surface-600 text-slate-400 hover:text-slate-200',
                    )}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {(directionChanged || instrumentChanged) && (
            <p className="text-[11px] text-amber-400 flex items-center gap-1">
              <AlertTriangle size={11} /> Check the final PnL below — it is not recalculated.
            </p>
          )}
        </div>

        <div className="rounded-lg bg-surface-700/40 border border-surface-600/50 p-3 space-y-2">
          <Label>Final realised PnL</Label>
          <input type="number" step="0.01" value={pnl} disabled={krakenLocked}
            onChange={(e) => setPnl(e.target.value)}
            className={cn(inputCls, 'font-mono disabled:opacity-50')} />
          {krakenLocked ? (
            <p className="text-[11px] text-slate-500">
              PnL reconciled with Kraken (fees &amp; funding included) — not editable.
            </p>
          ) : pnlChanged && newR != null ? (
            <p className="text-[11px] text-slate-400">
              Capital {delta >= 0 ? '+' : ''}{delta.toFixed(2)} · new result{' '}
              <span className={cn('font-mono font-semibold', newR >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                {newR >= 0 ? '+' : ''}{newR.toFixed(2)}R
              </span>{' '}
              · win-rate stats re-balanced
            </p>
          ) : null}
        </div>

        {(pnlChanged || directionChanged || instrumentChanged) && (
          <div className="space-y-1.5">
            <Label>Reason (kept in the edit history)</Label>
            <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
              className={inputCls} placeholder="e.g. fees missing, wrong pair selected…" />
          </div>
        )}

        {err && <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11} />{err}</p>}

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-surface-600 text-sm text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
            Cancel
          </button>
          <button type="button" onClick={() => void handleSave()} disabled={saving}
            className="flex-1 py-2 rounded-lg bg-brand-600/20 border border-brand-500/50 text-sm text-brand-300 font-medium hover:bg-brand-600/30 transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5">
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            Save changes
          </button>
        </div>
      </div>
    </div>
  )
}
