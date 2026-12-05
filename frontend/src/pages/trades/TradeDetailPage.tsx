// ── Trade Detail Page ─────────────────────────────────────────────────────
// /trades/:id  — View full trade details + manage lifecycle
//
// Actions available by status:
//   pending  → Activate (LIMIT triggered) | Cancel | Edit SL/notes
//   open     → Close all | Partial close TP | Edit SL/notes | Edit confidence
//   partial  → Close all | Partial close remaining TPs | Edit SL/notes
//   closed   → Read-only + P&L + editable close_notes + snapshots
//   cancelled→ Read-only

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, Loader2, AlertTriangle, CheckCircle2, X,
  TrendingUp, TrendingDown, Clock, ChevronDown, ChevronUp,
  Trash2, Edit3, Save, SlidersHorizontal, ShieldCheck, ShieldOff,
  ImagePlus, Maximize2, Columns2,
} from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { TradeReviewPanel, type StrategyRef } from '../../components/trades/TradeReviewPanel'
import { StrategyPicker } from '../../components/trades/StrategyPicker'
import { EditClosedTradeModal } from '../../components/trades/EditClosedTradeModal'
import { tradesApi, strategiesApi, automationApi } from '../../lib/api'
import { KrakenOrdersPanel } from '../../components/automation/KrakenOrdersPanel'
import { cn } from '../../lib/cn'
import { useProfile } from '../../context/ProfileContext'
import type { TradeOut, Strategy } from '../../types/api'

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function fmt(n: number | string | null | undefined, decimals = 2): string {
  if (n == null) return '—'
  const num = typeof n === 'string' ? parseFloat(n) : n
  if (isNaN(num)) return '—'
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

/** Format a price with dynamic precision based on magnitude.
 * >= 100  → 2 dp  (BTC, ETH)
 * >= 1    → 4 dp  (XRP, SOL)
 * >= 0.01 → 6 dp  (DOGE, etc.)
 * < 0.01  → 8 dp  (SHIB, etc.)
 */
function fmtPrice(n: number | string | null | undefined): string {
  if (n == null) return '—'
  const num = typeof n === 'string' ? parseFloat(n) : n
  if (isNaN(num)) return '—'
  const abs = Math.abs(num)
  const dp = abs >= 100 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 6 : 8
  return num.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })
}

/** Return the human-readable instrument name, falling back to the raw pair symbol. */
function displayPair(trade: TradeOut): string {
  return trade.instrument_display_name ?? trade.pair
}

function fmtDate(d: string | null | undefined): string {
  if (!d) return '—'
  return new Date(d).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

const STATUS_MAP: Record<string, { label: string; cls: string }> = {
  pending:   { label: '⏳ Pending',   cls: 'text-yellow-300 bg-yellow-500/10 border-yellow-500/30' },
  open:      { label: '🟢 Open',      cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30' },
  partial:   { label: '🟡 Partial',   cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30' },
  closed:    { label: '✅ Closed',    cls: 'text-slate-400 bg-surface-700 border-surface-600' },
  cancelled: { label: '❌ Cancelled', cls: 'text-slate-600 bg-surface-800 border-surface-700' },
}

// ─────────────────────────────────────────────────────────────────────────────
// Atoms
// ─────────────────────────────────────────────────────────────────────────────

const inputCls = [
  'w-full px-3 py-2 rounded-lg bg-surface-700 border border-surface-600',
  'text-sm text-slate-200 placeholder-slate-600',
  'focus:outline-none focus:border-brand-500/60 focus:ring-1 focus:ring-brand-500/30',
  'transition-colors',
].join(' ')

function InfoRow({ label, value, accent }: {
  label: string
  value: React.ReactNode
  accent?: 'green' | 'red' | 'amber' | 'brand' | null
}) {
  const cls = {
    green: 'text-emerald-300',
    red:   'text-red-400',
    amber: 'text-amber-300',
    brand: 'text-brand-300',
  }
  return (
    <div className="flex items-center justify-between py-2 border-b border-surface-700/50 last:border-0">
      <span className="text-xs text-slate-500">{label}</span>
      <span className={cn('text-xs font-mono font-medium', accent ? cls[accent] : 'text-slate-200')}>
        {value}
      </span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-surface-800 rounded-xl border border-surface-700 p-5 space-y-1">
      <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-3">{title}</p>
      {children}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────────────────────
// SplitLightbox — side-by-side entry vs close comparison
// ─────────────────────────────────────────────────────────────────────────────

function SplitLightbox({
  entryUrls,
  closeUrls,
  onClose,
}: {
  entryUrls: string[]
  closeUrls: string[]
  onClose: () => void
}) {
  const [entryIdx, setEntryIdx] = useState(0)
  const [closeIdx, setCloseIdx] = useState(0)

  const entryUrl = entryUrls[entryIdx] ?? null
  const closeUrl = closeUrls[closeIdx] ?? null

  const hasBoth = entryUrls.length > 0 && closeUrls.length > 0

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-black/95 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-2 text-slate-300">
          <Columns2 size={15} />
          <span className="text-xs font-semibold uppercase tracking-wider">Before / After comparison</span>
        </div>
        <button type="button" onClick={onClose}
          className="text-slate-400 hover:text-white bg-white/10 hover:bg-white/20 rounded-full p-1.5 transition-colors">
          <X size={16} />
        </button>
      </div>

      {/* Split panels */}
      <div className="flex flex-1 min-h-0 divide-x divide-white/10">
        {/* Entry side */}
        <div className="flex flex-col flex-1 min-w-0">
          <div className="flex items-center justify-between px-3 py-2 shrink-0">
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold">📸 Entry</span>
            {entryUrls.length > 1 && (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setEntryIdx((i) => Math.max(0, i - 1))}
                  disabled={entryIdx === 0}
                  className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 text-slate-300">
                  ‹
                </button>
                <span className="text-[10px] text-slate-500">{entryIdx + 1}/{entryUrls.length}</span>
                <button type="button" onClick={() => setEntryIdx((i) => Math.min(entryUrls.length - 1, i + 1))}
                  disabled={entryIdx === entryUrls.length - 1}
                  className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 text-slate-300">
                  ›
                </button>
              </div>
            )}
          </div>
          <div className="flex-1 flex items-center justify-center p-4 min-h-0">
            {entryUrl
              ? <img src={entryUrl} alt="entry" className="max-w-full max-h-full object-contain rounded-lg" />
              : <span className="text-slate-600 text-xs italic">No entry screenshot</span>}
          </div>
        </div>

        {/* Close side */}
        <div className="flex flex-col flex-1 min-w-0">
          <div className="flex items-center justify-between px-3 py-2 shrink-0">
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-semibold">📸 Close</span>
            {closeUrls.length > 1 && (
              <div className="flex items-center gap-1">
                <button type="button" onClick={() => setCloseIdx((i) => Math.max(0, i - 1))}
                  disabled={closeIdx === 0}
                  className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 text-slate-300">
                  ‹
                </button>
                <span className="text-[10px] text-slate-500">{closeIdx + 1}/{closeUrls.length}</span>
                <button type="button" onClick={() => setCloseIdx((i) => Math.min(closeUrls.length - 1, i + 1))}
                  disabled={closeIdx === closeUrls.length - 1}
                  className="text-[10px] px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 disabled:opacity-30 text-slate-300">
                  ›
                </button>
              </div>
            )}
          </div>
          <div className="flex-1 flex items-center justify-center p-4 min-h-0">
            {closeUrl
              ? <img src={closeUrl} alt="close" className="max-w-full max-h-full object-contain rounded-lg" />
              : <span className="text-slate-600 text-xs italic">No close screenshot</span>}
          </div>
        </div>
      </div>

      {/* Footer hint */}
      {hasBoth && (
        <div className="text-center py-2 shrink-0">
          <span className="text-[10px] text-slate-600">Click outside to close · Use ‹ › to navigate multiple screenshots</span>
        </div>
      )}
    </div>
  )
}

// SnapshotGallery — upload + display trade screenshots (entry or close)
// ─────────────────────────────────────────────────────────────────────────────

function SnapshotGallery({
  tradeId,
  urls,
  kind,
  onUpdated,
  readOnly = false,
  onCompare,
  hasOtherSide = false,
}: {
  tradeId: number
  urls: string[] | null
  kind: 'entry' | 'close'
  onUpdated: (updated: TradeOut) => void
  readOnly?: boolean
  onCompare?: (url: string) => void
  hasOtherSide?: boolean
}) {
  const [uploading, setUploading] = useState(false)
  const [deleting, setDeleting]   = useState<string | null>(null)
  const [err, setErr]             = useState<string | null>(null)
  const [lightbox, setLightbox]   = useState<string | null>(null)
  const [hovered, setHovered]     = useState(false)

  const list = urls ?? []

  const handleUploadFile = useCallback(async (file: File) => {
    setUploading(true); setErr(null)
    try {
      const updated = kind === 'entry'
        ? await tradesApi.uploadEntrySnapshot(tradeId, file)
        : await tradesApi.uploadCloseSnapshot(tradeId, file)
      onUpdated(updated)
    } catch (ex: unknown) {
      setErr((ex as Error).message)
    } finally {
      setUploading(false)
    }
  }, [kind, tradeId, onUpdated])

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    await handleUploadFile(file)
    e.target.value = ''
  }

  // Clipboard paste — active only while the gallery is hovered
  useEffect(() => {
    if (readOnly || !hovered) return
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile()
          if (!blob) continue
          void handleUploadFile(new File([blob], `paste-${Date.now()}.png`, { type: blob.type }))
          break
        }
      }
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [readOnly, hovered, handleUploadFile])

  const handleDelete = async (url: string) => {
    setDeleting(url); setErr(null)
    try {
      const updated = kind === 'entry'
        ? await tradesApi.deleteEntrySnapshot(tradeId, url)
        : await tradesApi.deleteCloseSnapshot(tradeId, url)
      onUpdated(updated)
    } catch (ex: unknown) {
      setErr((ex as Error).message)
    } finally {
      setDeleting(null)
    }
  }

  return (
    <div
      className="space-y-2"
      onMouseEnter={() => !readOnly && setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {/* Lightbox */}
      {lightbox && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
        >
          <img
            src={lightbox} alt="snapshot"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-xl shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setLightbox(null)}
            className="absolute top-4 right-4 text-slate-400 hover:text-white bg-black/50 rounded-full p-2"
          >
            <X size={18} />
          </button>
        </div>
      )}

      {/* Grid */}
      <div className="flex flex-wrap gap-2">
        {list.map((url) => (
          <div key={url} className="relative group w-24 h-24 rounded-lg overflow-hidden border border-surface-600 bg-surface-700 shrink-0">
            <img
              src={url} alt="snapshot"
              className="w-full h-full object-cover cursor-pointer"
              onClick={() => setLightbox(url)}
            />
            {/* View button */}
            <button
              type="button"
              onClick={() => setLightbox(url)}
              className="absolute top-1 left-1 opacity-0 group-hover:opacity-100 bg-black/60 text-white rounded p-0.5 transition-opacity"
            >
              <Maximize2 size={11} />
            </button>
            {/* Compare button — only when the other side has screenshots */}
            {onCompare && hasOtherSide && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onCompare(url) }}
                title="Compare entry vs close"
                className="absolute bottom-1 left-1 opacity-0 group-hover:opacity-100 bg-brand-600/80 text-white rounded p-0.5 transition-opacity"
              >
                <Columns2 size={11} />
              </button>
            )}
            {/* Delete button */}
            {!readOnly && (
              <button
                type="button"
                onClick={() => void handleDelete(url)}
                disabled={deleting === url}
                className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 bg-red-600/80 text-white rounded p-0.5 transition-opacity disabled:opacity-40"
              >
                {deleting === url ? <Loader2 size={11} className="animate-spin" /> : <X size={11} />}
              </button>
            )}
          </div>
        ))}

        {/* Upload button */}
        {!readOnly && (
          <label className={cn(
            'flex flex-col items-center justify-center gap-1 w-24 h-24 rounded-lg border-2 border-dashed cursor-pointer shrink-0 transition-colors',
            uploading
              ? 'border-brand-500/40 bg-brand-500/5 cursor-wait'
              : 'border-surface-600 hover:border-brand-500/50 hover:bg-brand-500/5',
          )}>
            {uploading
              ? <Loader2 size={18} className="text-brand-400 animate-spin" />
              : <ImagePlus size={18} className="text-slate-500" />}
            <span className="text-[9px] text-slate-600 text-center leading-tight">
              {uploading ? 'Uploading…' : 'Add\nscreenshot'}
            </span>
            <input
              type="file" accept="image/*" className="hidden"
              onChange={(e) => void handleUpload(e)}
              disabled={uploading}
            />
          </label>
        )}
      </div>

      {!readOnly && hovered && !uploading && (
        <p className="text-[10px] text-slate-600">⌘V / Ctrl+V to paste a screenshot</p>
      )}

      {list.length === 0 && readOnly && (
        <p className="text-xs text-slate-600 italic">No screenshots.</p>
      )}

      {err && (
        <p className="text-[11px] text-red-400 flex items-center gap-1">
          <AlertTriangle size={11} /> {err}
        </p>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Edit Trade modal (SL, confidence, notes, timeframe)
// ─────────────────────────────────────────────────────────────────────────────

const TIMEFRAMES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1']

function EditTradeModal({ trade, strategies, onClose, onSuccess }: {
  trade: TradeOut
  strategies: Strategy[]
  onClose: () => void
  onSuccess: (updated: TradeOut) => void
}) {
  const [strategyIds, setStrategyIds] = useState<number[]>(trade.strategy_ids ?? [])
  const [sl, setSl]           = useState(trade.stop_loss?.toString() ?? '')
  const [tf, setTf]           = useState(trade.analyzed_timeframe ?? '')
  const [conf, setConf]       = useState(trade.confidence_score?.toString() ?? '')
  // CFD/Crypto leverage + margin
  const [leverage, setLeverage]     = useState(trade.leverage ? String(Math.round(Number(trade.leverage))) : '')
  const [marginUsed, setMarginUsed] = useState(trade.margin_used ?? '')
  // Pending-only amend
  const [entryAmend, setEntryAmend] = useState(trade.entry_price?.toString() ?? '')
  const [tpAmend, setTpAmend]       = useState<{ price: string; pct: string }[]>(
    trade.positions.map((p) => ({ price: p.take_profit_price ?? '', pct: String(p.lot_percentage) }))
  )
  // Runner trailing % — editable while runner not yet activated
  const [runnerTrailingPct, setRunnerTrailingPct] = useState(
    trade.runner_trailing_pct ? parseFloat(trade.runner_trailing_pct).toString() : ''
  )
  const runnerActivated = trade.runner_activated_at != null
  const [saving, setSaving]   = useState(false)
  const [err, setErr]         = useState<string | null>(null)

  const isPending = trade.status === 'pending'
  const isLong    = trade.direction === 'LONG'

  // Use amended entry if set, otherwise original
  const effectiveEntry = entryAmend !== '' && !isNaN(Number(entryAmend)) ? Number(entryAmend) : parseFloat(trade.entry_price)
  const slNum     = sl !== '' && !isNaN(Number(sl)) ? Number(sl) : null
  const slDist    = slNum != null ? Math.abs(effectiveEntry - slNum) : null
  const slPct     = slDist != null && effectiveEntry > 0 ? (slDist / effectiveEntry * 100) : null
  const slWrong   = slNum != null && ((isLong && slNum >= effectiveEntry) || (!isLong && slNum <= effectiveEntry))

  // Liq price warning (Crypto only — Kraken Futures MMR 0.5%)
  const isCryptoTrade  = trade.asset_class?.toLowerCase() === 'crypto'
  const CRYPTO_MMR_EDIT = 0.005
  const editLevNum     = leverage !== '' && !isNaN(Number(leverage))
    ? Number(leverage)
    : trade.leverage ? Number(trade.leverage) : null
  const editLiqPrice   = isCryptoTrade && editLevNum != null && editLevNum > 1
    ? isLong
      ? effectiveEntry * (1 - 1 / editLevNum + CRYPTO_MMR_EDIT)
      : effectiveEntry * (1 + 1 / editLevNum - CRYPTO_MMR_EDIT)
    : null
  const editLiqBeforeSl = editLiqPrice != null && slNum != null && !slWrong
    ? (isLong ? slNum <= editLiqPrice : slNum >= editLiqPrice)
    : false

  const riskOrig    = parseFloat(trade.risk_amount)
  // Use initial_stop_loss so unit calculation is correct after BE move
  const slDistOrig  = Math.abs(parseFloat(trade.entry_price) - parseFloat(trade.initial_stop_loss ?? trade.stop_loss))
  const units       = slDistOrig > 0 ? riskOrig / slDistOrig : 0
  const newRisk     = slDist != null && slDist > 0 && !isPending ? units * slDist : null
  const riskChanged = newRisk != null && Math.abs(newRisk - riskOrig) > 0.001

  const tpTotal  = tpAmend.reduce((s, t) => s + (Number(t.pct) || 0), 0)
  const tpValid  = tpTotal === 100

  const handleSave = async () => {
    if (slWrong) { setErr(`SL must be ${isLong ? 'below' : 'above'} entry (${fmt(effectiveEntry, 4)})`); return }
    if (isPending && !tpValid) { setErr(`TP allocations must sum to 100% (currently ${tpTotal}%)`); return }
    setSaving(true); setErr(null)
    try {
      const payload: Parameters<typeof tradesApi.update>[1] = {
        stop_loss:          sl || undefined,
        analyzed_timeframe: tf || undefined,
        confidence_score:   conf !== '' ? parseInt(conf) : undefined,
        leverage:           leverage !== '' ? Number(leverage) : undefined,
        margin_used:        marginUsed !== '' ? Number(marginUsed) : undefined,
      }
      const initialIds = trade.strategy_ids ?? []
      if (strategyIds.length !== initialIds.length || strategyIds.some((id) => !initialIds.includes(id))) {
        payload.strategy_ids = strategyIds
      }
      // Pending-only: amend entry + positions
      if (isPending) {
        if (entryAmend && entryAmend !== trade.entry_price?.toString()) {
          payload.entry_price = entryAmend
        }
        payload.amend_positions = tpAmend
          .filter((t) => t.price !== '')
          .map((t, i) => ({
            position_number: i + 1,
            take_profit_price: t.price,
            lot_percentage: Number(t.pct),
          }))
      }
      // Runner trailing % — allowed as long as runner not yet activated
      const runnerPos = trade.positions.find((p) => p.is_runner)
      if (runnerPos && !runnerActivated && runnerTrailingPct !== '' && runnerTrailingPct !== (trade.runner_trailing_pct ?? '')) {
        payload.runner_trailing_pct = Number(runnerTrailingPct)
      }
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
      <div className="w-full max-w-sm bg-surface-800 rounded-2xl border border-surface-700 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={15} className="text-brand-400" />
            <h2 className="text-sm font-semibold text-slate-200">Edit — {displayPair(trade)}</h2>
          </div>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-300">
            <X size={16} />
          </button>
        </div>

        {/* ── Pending-only: Amend entry ──────────────────────────────── */}
        {isPending && (
          <div className="rounded-lg bg-yellow-500/5 border border-yellow-500/20 p-3 space-y-3">
            <p className="text-[10px] uppercase tracking-wider text-yellow-400/70 font-semibold flex items-center gap-1.5">
              ⏳ Amend LIMIT order — only available before trigger
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-400">Entry price (LIMIT target)</label>
              <div className="flex">
                <input type="number" step="any" min="0"
                  value={entryAmend} onChange={(e) => setEntryAmend(e.target.value)}
                  className={cn(inputCls, 'rounded-r-none border-r-0')}
                  placeholder={fmt(trade.entry_price, 4)}
                />
                <span className="shrink-0 px-2.5 py-2 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">
                  {trade.pair?.split('/')[1] ?? 'USD'}
                </span>
              </div>
              <p className="text-[10px] text-slate-600">
                Changing entry recalculates risk_amount and lot sizes at save time.
              </p>
            </div>

            {/* TP rows */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-400">Take-profit targets</label>
                <span className={cn('text-[10px] font-mono font-semibold', tpValid ? 'text-emerald-400' : 'text-amber-400')}>
                  {tpTotal}% {tpValid ? '✓' : '≠ 100'}
                </span>
              </div>
              {tpAmend.map((tp, i) => {
                const posData = trade.positions[i]
                const isRunnerRow = posData?.is_runner === true
                return (
                  <div key={i} className="grid grid-cols-[auto_1fr_4rem] items-center gap-2">
                    <span className="text-[11px] text-slate-500 font-mono w-8">
                      {isRunnerRow ? '🚀' : `TP${i + 1}`}
                    </span>
                    {isRunnerRow ? (
                      <div className="col-span-2 flex items-center gap-2">
                        <input type="number" step="0.01" min="0.5" max="50"
                          value={runnerTrailingPct}
                          onChange={(e) => setRunnerTrailingPct(e.target.value)}
                          disabled={runnerActivated}
                          className={cn(inputCls, 'text-xs py-1.5 w-20', runnerActivated && 'opacity-50 cursor-not-allowed')}
                          placeholder="5"
                        />
                        <span className="text-[10px] text-slate-500">% trailing</span>
                        {runnerActivated && (
                          <span className="text-[10px] text-amber-400/70">● active — cannot change</span>
                        )}
                      </div>
                    ) : (
                      <>
                        <input type="number" step="any" min="0"
                          value={tp.price} onChange={(e) => setTpAmend((prev) => prev.map((x, j) => j === i ? { ...x, price: e.target.value } : x))}
                          className={cn(inputCls, 'text-xs py-1.5')}
                          placeholder="price"
                        />
                        <div className="flex items-center">
                          <input type="number" step="1" min="1" max="100"
                            value={tp.pct} onChange={(e) => setTpAmend((prev) => prev.map((x, j) => j === i ? { ...x, pct: e.target.value } : x))}
                            className={cn(inputCls, 'text-xs py-1.5 rounded-r-none border-r-0 w-full')}
                          />
                          <span className="shrink-0 px-1.5 py-1.5 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">%</span>
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* ── Stop Loss ──────────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400 flex items-center gap-1">
            Stop Loss
            <span className={cn('ml-1 text-[10px] px-1.5 py-0.5 rounded border font-semibold',
              'text-red-400 bg-red-500/10 border-red-500/30'
            )}>
              {isLong ? 'below entry' : 'above entry'}
            </span>
          </label>
          <div className="flex">
            <input
              autoFocus={!isPending} type="number" step="any" min="0"
              value={sl} onChange={(e) => setSl(e.target.value)}
              className={cn(inputCls, 'rounded-r-none border-r-0', slWrong && 'border-red-500/60')}
              placeholder={fmt(trade.stop_loss, 4)}
            />
            <span className="shrink-0 px-2.5 py-2 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">
              {trade.pair?.split('/')[1] ?? 'USD'}
            </span>
          </div>
          {slWrong && (
            <p className="text-[10px] text-red-400 flex items-center gap-1">
              <AlertTriangle size={10} /> SL must be {isLong ? 'below' : 'above'} entry {fmt(effectiveEntry, 4)}
            </p>
          )}
          {slDist != null && !slWrong && slPct != null && (
            <div className="flex items-center gap-3 text-[10px]">
              <span className="text-slate-600">
                Distance: <span className="font-mono text-slate-400">{fmt(slDist, 4)} ({slPct.toFixed(2)}%)</span>
              </span>
              {riskChanged && newRisk != null && (
                <span className={cn('font-mono font-semibold', newRisk > riskOrig ? 'text-amber-400' : 'text-emerald-400')}>
                  Risk → {fmt(newRisk)} {newRisk > riskOrig ? '⬆' : '⬇'}
                </span>
              )}
            </div>
          )}
          {editLiqPrice != null && (
            <p className={cn(
              'text-[10px] font-mono flex items-center gap-1',
              editLiqBeforeSl ? 'text-red-400' : 'text-slate-500',
            )}>
              {editLiqBeforeSl
                ? <AlertTriangle size={9} className="shrink-0" />
                : <span className="text-slate-600">⚡</span>}
              Liq. est. {editLiqPrice.toFixed(4)}
              {editLiqBeforeSl && (
                <span className="text-red-400/80"> — SL hit after liq! Reduce leverage or move SL closer to entry.</span>
              )}
            </p>
          )}
        </div>

        {/* ── Strategies ─────────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Strategies</label>
          <StrategyPicker strategies={strategies} value={strategyIds} onChange={setStrategyIds} />
        </div>

        {/* ── Timeframe ──────────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Analysed timeframe</label>
          <div className="flex flex-wrap gap-1.5">
            {TIMEFRAMES.map((t) => (
              <button key={t} type="button"
                onClick={() => setTf(t)}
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

        {/* ── Confidence ─────────────────────────────────────────────── */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400 flex items-center justify-between">
            <span>Confidence score</span>
            <span className={cn('font-mono font-bold text-sm',
              conf === '' ? 'text-slate-600' :
              parseInt(conf) >= 7 ? 'text-emerald-400' :
              parseInt(conf) >= 5 ? 'text-amber-400' : 'text-red-400'
            )}>
              {conf !== '' ? `${conf}/10` : '—'}
            </span>
          </label>
          <input
            type="range" min="0" max="10" step="1"
            value={conf !== '' ? conf : 5}
            onChange={(e) => setConf(e.target.value)}
            className="w-full accent-brand-500"
          />
          <div className="flex justify-between text-[9px] text-slate-600">
            <span>0 — No conviction</span>
            <span>10 — Max conviction</span>
          </div>
        </div>

        {/* ── Leverage & Margin (Crypto, non-pending) ─────────────────── */}
        {!isPending && trade.asset_class?.toLowerCase() === 'crypto' && (
          <div className="rounded-lg bg-surface-700/40 border border-surface-600/50 p-3 space-y-3">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              Leverage &amp; Margin — correct recorded values
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-400 flex items-center justify-between">
                  <span>Leverage</span>
                  <span className="font-mono font-bold text-brand-400">
                    {leverage !== '' ? `×${leverage}` : '—'}
                  </span>
                </label>
                <input
                  type="number" step="1" min="1" max="1000"
                  value={leverage}
                  onChange={(e) => setLeverage(e.target.value)}
                  className={cn(inputCls, 'text-xs')}
                  placeholder={trade.leverage ? String(Math.round(Number(trade.leverage))) : '×'}
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-400">
                  Margin (USD)
                </label>
                <div className="flex">
                  <input
                    type="number" step="0.01" min="0"
                    value={marginUsed}
                    onChange={(e) => setMarginUsed(e.target.value)}
                    className={cn(inputCls, 'rounded-r-none border-r-0 text-xs')}
                    placeholder={trade.margin_used ?? '0.00'}
                  />
                  <span className="shrink-0 px-2 py-2 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">
                    $
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {err && <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11} />{err}</p>}

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-surface-600 text-sm text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
            Cancel
          </button>
          <button type="button" onClick={() => void handleSave()} disabled={saving || slWrong}
            className="flex-1 py-2 rounded-lg bg-brand-600/20 border border-brand-500/50 text-sm text-brand-300 font-medium hover:bg-brand-600/30 transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5">
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            Save changes
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Automated close button — sends market close via Kraken automation
// ─────────────────────────────────────────────────────────────────────────────

function AutomatedCloseButton({ tradeId, onSuccess }: {
  tradeId: number
  onSuccess: (updated: TradeOut) => void
}) {
  const [closing, setClosing] = useState(false)
  const [err, setErr]         = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)

  async function handleClose() {
    setClosing(true); setErr(null)
    try {
      await automationApi.closeTrade(tradeId)
      const updated = await tradesApi.get(tradeId)
      onSuccess(updated)
    } catch (e: unknown) {
      setErr((e as Error).message)
    } finally {
      setClosing(false)
      setConfirm(false)
    }
  }

  if (!confirm) {
    return (
      <button
        type="button"
        onClick={() => setConfirm(true)}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-xs text-emerald-300 font-medium hover:bg-emerald-600/30 transition-colors"
      >
        <CheckCircle2 size={11} />
        Close on Kraken
      </button>
    )
  }

  return (
    <div className="flex items-center gap-1.5">
      <span className="text-xs text-amber-300">Market close?</span>
      <button
        type="button"
        onClick={() => void handleClose()}
        disabled={closing}
        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/30 border border-emerald-500/50 text-xs text-emerald-300 font-medium hover:bg-emerald-600/40 transition-colors disabled:opacity-40"
      >
        {closing ? <Loader2 size={10} className="animate-spin" /> : <CheckCircle2 size={10} />}
        Confirm
      </button>
      <button
        type="button"
        onClick={() => setConfirm(false)}
        className="px-2 py-1.5 rounded-lg bg-surface-700 border border-surface-600 text-xs text-slate-400 hover:text-slate-200 transition-colors"
      >
        Cancel
      </button>
      {err && <span className="text-xs text-red-400">{err}</span>}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Close-all modal (with close notes + screenshot upload)
// ─────────────────────────────────────────────────────────────────────────────

function CloseAllModal({ trade, onClose, onSuccess }: {
  trade: TradeOut
  onClose: () => void
  onSuccess: (updated: TradeOut) => void
}) {
  const [exitPrice, setExitPrice]       = useState('')
  const [closeNotes, setCloseNotes]     = useState('')
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [saving, setSaving]             = useState(false)
  const [uploadStep, setUploadStep]     = useState(false)
  const [err, setErr]                   = useState<string | null>(null)

  const handleClose = async () => {
    if (!exitPrice || isNaN(Number(exitPrice))) { setErr('Exit price required'); return }
    setSaving(true); setErr(null)
    try {
      // 1. Close the trade (with notes)
      let updated = await tradesApi.close(trade.id, {
        exit_price: exitPrice,
        close_notes: closeNotes || null,
      })
      // 2. Upload any pending snapshots one by one
      if (pendingFiles.length > 0) {
        setUploadStep(true)
        for (const f of pendingFiles) {
          updated = await tradesApi.uploadCloseSnapshot(updated.id, f)
        }
      }
      onSuccess(updated)
    } catch (e: unknown) {
      setErr((e as Error).message)
    } finally {
      setSaving(false)
      setUploadStep(false)
    }
  }

  const addFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    setPendingFiles((prev) => [...prev, ...files])
    e.target.value = ''
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-md bg-surface-800 rounded-2xl border border-surface-700 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">Close trade — {displayPair(trade)}</h2>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-300">
            <X size={16} />
          </button>
        </div>

        {/* Summary */}
        <div className="space-y-1">
          <p className="text-xs text-slate-500">This will close ALL open positions at the exit price.</p>
          <div className="rounded-lg bg-surface-700/60 px-3 py-2 text-xs text-slate-400 space-y-0.5">
            <div className="flex justify-between">
              <span>Entry</span>
              <span className="font-mono">{fmtPrice(trade.entry_price)}</span>
            </div>
            <div className="flex justify-between">
              <span>Stop loss</span>
              <span className="font-mono text-red-400">{fmtPrice(trade.stop_loss)}</span>
            </div>
            <div className="flex justify-between">
              <span>Initial risk</span>
              <span className="font-mono text-red-400">−{fmt(trade.risk_amount)}</span>
            </div>
            {trade.current_risk != null && (
              <div className="flex justify-between">
                <span>Current risk</span>
                <span className={cn(
                  'font-mono font-semibold',
                  parseFloat(trade.current_risk) === 0 ? 'text-emerald-400'
                  : parseFloat(trade.current_risk) < parseFloat(trade.risk_amount) ? 'text-amber-400'
                  : 'text-red-400',
                )}>
                  {parseFloat(trade.current_risk) === 0 ? '0,00 ✓ at BE' : `−${fmt(trade.current_risk)}`}
                </span>
              </div>
            )}
            {trade.booked_pnl != null && parseFloat(trade.booked_pnl) !== 0 && (
              <div className="flex justify-between border-t border-surface-600/60 pt-0.5 mt-0.5">
                <span>Booked P&L</span>
                <span className={cn('font-mono font-semibold', parseFloat(trade.booked_pnl) >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                  {parseFloat(trade.booked_pnl) >= 0 ? '+' : ''}{fmt(trade.booked_pnl)}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Exit price */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Exit price *</label>
          <div className="flex">
            <input
              autoFocus type="number" step="any" min="0"
              value={exitPrice} onChange={(e) => setExitPrice(e.target.value)}
              placeholder="0.00"
              className={cn(inputCls, 'rounded-r-none border-r-0')}
            />
            <span className="shrink-0 px-2.5 py-2 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">
              {trade.pair?.split('/')[1] ?? 'USD'}
            </span>
          </div>
        </div>

        {/* Quick P&L preview */}
        {exitPrice && !isNaN(Number(exitPrice)) && (() => {
          const entry   = parseFloat(trade.entry_price)
          const exit_   = Number(exitPrice)
          const risk    = parseFloat(trade.risk_amount)
          const refSl   = parseFloat(trade.initial_stop_loss ?? trade.stop_loss)
          const dist    = Math.abs(entry - refSl)
          if (dist === 0) return null
          const totalUnits = risk / dist
          const openPositions = trade.positions.filter((p) => p.status === 'open')
          const openPct = openPositions.reduce((s, p) => s + parseFloat(p.lot_percentage), 0)
          const remainingUnits = totalUnits * (openPct / 100)
          const diff  = trade.direction === 'LONG' ? exit_ - entry : entry - exit_
          const pnl   = remainingUnits * diff
          const booked = trade.booked_pnl ? parseFloat(trade.booked_pnl) : 0
          const totalEstPnl = pnl + booked
          const isPos = totalEstPnl >= 0
          return (
            <div className="space-y-1">
              {booked !== 0 && (
                <div className="rounded-lg px-3 py-1.5 text-xs flex items-center justify-between bg-surface-700/60 border border-surface-600">
                  <span className="text-slate-500">Remaining ({openPct.toFixed(0)}% of position)</span>
                  <span className={cn('font-mono font-semibold', pnl >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                    {pnl >= 0 ? '+' : ''}{pnl.toFixed(2)}
                  </span>
                </div>
              )}
              <div className={cn(
                'rounded-lg px-3 py-2 text-xs flex items-center justify-between',
                isPos ? 'bg-emerald-500/10 border border-emerald-500/30' : 'bg-red-500/10 border border-red-500/30',
              )}>
                <span className="text-slate-400">{booked !== 0 ? 'Total Est. P&L (incl. booked)' : 'Est. P&L'}</span>
                <span className={cn('font-mono font-bold', isPos ? 'text-emerald-300' : 'text-red-400')}>
                  {isPos ? '+' : ''}{totalEstPnl.toFixed(2)}
                </span>
              </div>
            </div>
          )
        })()}

        {/* Close notes */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
            Post-trade notes
            <span className="text-[10px] text-slate-600">(optional — editable later)</span>
          </label>
          <textarea
            value={closeNotes}
            onChange={(e) => setCloseNotes(e.target.value)}
            rows={3}
            className={cn(inputCls, 'resize-none text-xs')}
            placeholder="What happened? Key lessons? Would you take this again?"
          />
        </div>

        {/* Close screenshots */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400 flex items-center gap-1.5">
            Closing screenshots
            <span className="text-[10px] text-slate-600">(optional — can upload after close too)</span>
          </label>
          <div className="flex flex-wrap gap-2">
            {pendingFiles.map((f, i) => (
              <div key={i} className="relative w-20 h-20 rounded-lg overflow-hidden border border-surface-600 bg-surface-700">
                <img src={URL.createObjectURL(f)} alt={f.name} className="w-full h-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPendingFiles((prev) => prev.filter((_, j) => j !== i))}
                  className="absolute top-0.5 right-0.5 bg-red-600/80 text-white rounded p-0.5"
                >
                  <X size={10} />
                </button>
              </div>
            ))}
            <label className={cn(
              'flex flex-col items-center justify-center gap-1 w-20 h-20 rounded-lg border-2 border-dashed cursor-pointer shrink-0 transition-colors',
              'border-surface-600 hover:border-brand-500/50 hover:bg-brand-500/5',
            )}>
              <ImagePlus size={16} className="text-slate-500" />
              <span className="text-[9px] text-slate-600 text-center leading-tight">Add</span>
              <input type="file" accept="image/*" multiple className="hidden" onChange={addFiles} />
            </label>
          </div>
        </div>

        {err && <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11} />{err}</p>}
        {uploadStep && (
          <p className="text-[11px] text-brand-400 flex items-center gap-1.5">
            <Loader2 size={11} className="animate-spin" /> Uploading screenshots…
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-surface-600 text-sm text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
            Cancel
          </button>
          <button type="button" onClick={() => void handleClose()} disabled={saving || !exitPrice}
            className="flex-1 py-2 rounded-lg bg-emerald-600/20 border border-emerald-500/50 text-sm text-emerald-300 font-medium hover:bg-emerald-600/30 transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5">
            {saving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
            Confirm close
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Partial-close modal (per TP)
// ─────────────────────────────────────────────────────────────────────────────

function PartialCloseModal({ trade, positionNumber, onClose, onSuccess }: {
  trade: TradeOut
  positionNumber: number
  onClose: () => void
  onSuccess: (updated: TradeOut) => void
}) {
  const pos = trade.positions.find((p) => p.position_number === positionNumber)

  const [exitPrice, setExitPrice]   = useState(pos?.take_profit_price ?? '')
  const [moveToBe, setMoveToBe]     = useState(false)
  const [saving, setSaving]         = useState(false)
  const [err, setErr]               = useState<string | null>(null)

  const handleClose = async () => {
    if (!exitPrice || isNaN(Number(exitPrice))) { setErr('Exit price required'); return }
    setSaving(true); setErr(null)
    try {
      const updated = await tradesApi.partialClose(trade.id, {
        position_number: positionNumber,
        exit_price: exitPrice,
        move_to_be: moveToBe,
      })
      onSuccess(updated)
    } catch (e: unknown) {
      setErr((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div className="w-full max-w-sm max-h-[90vh] overflow-y-auto bg-surface-800 rounded-2xl border border-surface-700 shadow-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-200">
            Close TP#{positionNumber} — {displayPair(trade)}
          </h2>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-300">
            <X size={16} />
          </button>
        </div>

        {pos && (
          <div className="rounded-lg bg-surface-700/60 px-3 py-2 text-xs text-slate-400 space-y-0.5">
            <div className="flex justify-between">
              <span>TP target</span>
              <span className="font-mono text-emerald-400">{fmtPrice(pos.take_profit_price)}</span>
            </div>
            <div className="flex justify-between">
              <span>Allocation</span>
              <span className="font-mono">{pos.lot_percentage}%</span>
            </div>
            {(() => {
              const entry  = parseFloat(trade.entry_price)
              const refSl  = parseFloat(trade.initial_stop_loss ?? trade.stop_loss)
              const dist   = Math.abs(entry - refSl)
              if (dist === 0) return null
              const totalUnits = parseFloat(trade.risk_amount) / dist
              const posUnits   = totalUnits * (parseFloat(pos.lot_percentage) / 100)
              return (
                <div className="flex justify-between">
                  <span>Quantity</span>
                  <span className="font-mono text-slate-300">{posUnits.toFixed(6)}</span>
                </div>
              )
            })()}
          </div>
        )}

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Actual exit price *</label>
          <div className="flex">
            <input
              autoFocus type="number" step="any" min="0"
              value={exitPrice} onChange={(e) => setExitPrice(e.target.value)}
              placeholder="0.00"
              className={cn(inputCls, 'rounded-r-none border-r-0')}
            />
            <span className="shrink-0 px-2.5 py-2 rounded-r-lg border border-surface-600 bg-surface-700/60 text-xs text-slate-500">
              {trade.pair?.split('/')[1] ?? 'USD'}
            </span>
          </div>
        </div>

        {/* P&L preview for this TP slice */}
        {exitPrice && !isNaN(Number(exitPrice)) && pos && (() => {
          const entry    = parseFloat(trade.entry_price)
          const exit_    = Number(exitPrice)
          const refSl    = parseFloat(trade.initial_stop_loss ?? trade.stop_loss)
          const dist     = Math.abs(entry - refSl)
          if (dist === 0) return null
          const totalUnits = parseFloat(trade.risk_amount) / dist
          const posUnits   = totalUnits * (parseFloat(pos.lot_percentage) / 100)
          const diff       = trade.direction === 'LONG' ? exit_ - entry : entry - exit_
          const pnl        = posUnits * diff
          const isPos      = pnl >= 0
          return (
            <div className={cn(
              'rounded-lg px-3 py-2 text-xs flex items-center justify-between',
              isPos ? 'bg-emerald-500/10 border border-emerald-500/30' : 'bg-red-500/10 border border-red-500/30',
            )}>
              <span className="text-slate-400">Est. P&L (TP{positionNumber})</span>
              <span className={cn('font-mono font-bold', isPos ? 'text-emerald-300' : 'text-red-400')}>
                {isPos ? '+' : ''}{pnl.toFixed(2)}
              </span>
            </div>
          )
        })()}

        {/* Move SL to breakeven */}
        <label className="flex items-center gap-2.5 cursor-pointer group">
          <div onClick={() => setMoveToBe((v) => !v)}
            className={cn(
              'w-8 h-4.5 rounded-full border transition-colors flex items-center',
              moveToBe ? 'bg-brand-600/40 border-brand-500/60' : 'bg-surface-700 border-surface-600',
            )}>
            <span className={cn(
              'w-3.5 h-3.5 rounded-full bg-slate-400 transition-transform ml-0.5',
              moveToBe ? 'translate-x-3.5 bg-brand-400' : '',
            )} />
          </div>
          <span className="text-xs text-slate-400 group-hover:text-slate-200 transition-colors">
            Move SL to breakeven after this TP
          </span>
        </label>

        {err && <p className="text-[11px] text-red-400 flex items-center gap-1"><AlertTriangle size={11} />{err}</p>}

        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-surface-600 text-sm text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
            Cancel
          </button>
          <button type="button" onClick={() => void handleClose()} disabled={saving || !exitPrice}
            className="flex-1 py-2 rounded-lg bg-brand-600/20 border border-brand-500/50 text-sm text-brand-300 font-medium hover:bg-brand-600/30 transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5">
            {saving ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
            Book TP#{positionNumber}
          </button>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Main page
// ─────────────────────────────────────────────────────────────────────────────

export function TradeDetailPage() {
  const { id }   = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { activeProfile } = useProfile()

  const [trade, setTrade]           = useState<TradeOut | null>(null)
  const [loading, setLoading]       = useState(true)
  const [error, setError]           = useState<string | null>(null)

  // Strategies (global + profile) — loaded once profile is known
  const [strategies, setStrategies] = useState<Strategy[]>([])
  const strategyMap = useMemo(() => new Map(strategies.map((s) => [s.id, s])), [strategies])

  // Post-close review banner (dismissed per session via local state)
  const [bannerDismissed, setBannerDismissed]   = useState(false)

  // Modal state
  const [showCloseAll, setShowCloseAll]         = useState(false)
  const [showEditTrade, setShowEditTrade]        = useState(false)
  const [partialTpId, setPartialTpId]           = useState<number | null>(null)

  // Entry notes editing (setup rationale — editable on open trades)
  const [editingNotes, setEditingNotes]         = useState(false)
  const [notesValue, setNotesValue]             = useState('')
  const [savingNotes, setSavingNotes]           = useState(false)

  // Close notes editing (post-trade review — always editable, including closed)
  const [closeNotesValue, setCloseNotesValue]     = useState('')
  const [savingCloseNotes, setSavingCloseNotes]   = useState(false)

  // Split comparison lightbox (entry vs close)
  const [splitLightbox, setSplitLightbox] = useState<{ side: 'entry' | 'close'; url: string } | null>(null)

  // Action states
  const [activating, setActivating]             = useState(false)
  const [cancelling, setCancelling]             = useState(false)
  const [deleting, setDeleting]                 = useState(false)
  const [movingBe, setMovingBe]                 = useState(false)
  const [confirmBe, setConfirmBe]               = useState(false)
  const [actionError, setActionError]           = useState<string | null>(null)

  // Expanded sections
  const [showPositions, setShowPositions]       = useState(true)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true); setError(null)
    try {
      const t = await tradesApi.get(Number(id))
      setTrade(t)
      setNotesValue(t.notes ?? '')
      setCloseNotesValue(t.close_notes ?? '')
    } catch (e: unknown) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { void load() }, [load])

  // ── Pending fill polling (automated LIMIT trades only) ────────────────────
  // Polls sync-fill every 15 s while the trade is pending + has automation.
  // When the LIMIT entry fills on Kraken: activates trade + places SL/TP.
  useEffect(() => {
    if (!trade?.automation_enabled || trade.status !== 'pending') return

    const poll = async () => {
      try {
        const res = await automationApi.syncFill(trade.id)
        if (res.filled) {
          // Reload full trade to pick up new status + risk
          const updated = await tradesApi.get(trade.id)
          setTrade(updated)
        }
      } catch {
        // Polling errors are silent — do not spam the UI
      }
    }

    // Run immediately, then every 15 s
    void poll()
    const timer = setInterval(poll, 15_000)
    return () => clearInterval(timer)
  }, [trade?.id, trade?.automation_enabled, trade?.status])

  // ── SL/TP fill polling (automated open/partial trades) ───────────────────
  // Polls sync-sl-tp every 30 s while trade is open/partial + automated.
  // When a SL or TP fills on Kraken: reconciles PnL + profile capital.
  useEffect(() => {
    if (!trade?.automation_enabled) return
    if (trade.status !== 'open' && trade.status !== 'partial') return

    const poll = async () => {
      try {
        const res = await automationApi.syncSlTp(trade.id)
        if (res.processed > 0) {
          // Reload full trade to reflect new status / PnL
          const updated = await tradesApi.get(trade.id)
          setTrade(updated)
        }
      } catch {
        // Polling errors are silent
      }
    }

    // Run immediately, then every 30 s
    void poll()
    const timer = setInterval(poll, 30_000)
    return () => clearInterval(timer)
  }, [trade?.id, trade?.automation_enabled, trade?.status])

  // Load strategies to resolve names for strategy_ids on this trade
  useEffect(() => {
    if (!activeProfile) { setStrategies([]); return }
    strategiesApi.list(activeProfile.id).then(setStrategies).catch(() => setStrategies([]))
  }, [activeProfile])

  // ── Actions ────────────────────────────────────────────────────────────────

  async function handleActivate() {
    if (!trade) return
    setActivating(true); setActionError(null)
    try {
      const updated = await tradesApi.activate(trade.id)
      setTrade(updated)
    } catch (e: unknown) {
      setActionError((e as Error).message)
    } finally {
      setActivating(false)
    }
  }

  async function handleCancel() {
    if (!trade) return
    setCancelling(true); setActionError(null)
    try {
      const updated = await tradesApi.cancel(trade.id)
      setTrade(updated)
    } catch (e: unknown) {
      setActionError((e as Error).message)
    } finally {
      setCancelling(false)
    }
  }

  async function handleDelete() {
    if (!trade) return
    setDeleting(true); setActionError(null)
    try {
      await tradesApi.delete(trade.id)
      navigate('/trades')
    } catch (e: unknown) {
      setActionError((e as Error).message)
      setDeleting(false)
    }
  }

  async function handleBreakeven() {
    if (!trade) return
    setMovingBe(true); setConfirmBe(false); setActionError(null)
    try {
      if (trade.automation_enabled) {
        await automationApi.moveToBreakeven(trade.id)
        // Reload trade to pick up updated current_risk
        const updated = await tradesApi.get(trade.id)
        setTrade(updated)
      } else {
        const updated = await tradesApi.breakeven(trade.id)
        setTrade(updated)
      }
    } catch (e: unknown) {
      setActionError((e as Error).message)
    } finally {
      setMovingBe(false)
    }
  }

  async function handleSaveNotes() {
    if (!trade) return
    setSavingNotes(true); setActionError(null)
    try {
      const updated = await tradesApi.update(trade.id, { notes: notesValue })
      setTrade(updated)
      setEditingNotes(false)
    } catch (e: unknown) {
      setActionError(`Failed to save notes: ${(e as Error).message}`)
    } finally {
      setSavingNotes(false)
    }
  }

  async function handleSaveCloseNotes() {
    if (!trade) return
    setSavingCloseNotes(true); setActionError(null)
    try {
      const updated = await tradesApi.update(trade.id, { close_notes: closeNotesValue })
      setTrade(updated)
    } catch (e: unknown) {
      setActionError(`Failed to save close notes: ${(e as Error).message}`)
    } finally {
      setSavingCloseNotes(false)
    }
  }

  // ── Computed ───────────────────────────────────────────────────────────────

  const pnlNum    = trade?.realized_pnl ? parseFloat(trade.realized_pnl) : null
  const riskNum   = trade ? parseFloat(trade.risk_amount) : null
  const entryNum  = trade ? parseFloat(trade.entry_price) : null
  const slNum     = trade ? parseFloat(trade.stop_loss) : null
  const slDist    = entryNum != null && slNum != null ? Math.abs(entryNum - slNum) : null
  const slPct     = entryNum != null && slDist != null ? (slDist / entryNum) * 100 : null
  const isActive  = trade?.status === 'open' || trade?.status === 'partial'
  const isPending = trade?.status === 'pending'
  const isClosed  = trade?.status === 'closed'
  const isCancelled = trade?.status === 'cancelled'
  const isReadOnly = isCancelled  // closed trades allow close_notes/screenshots
  const isAtBe    = trade != null && Math.abs(parseFloat(trade.stop_loss) - parseFloat(trade.entry_price)) < 0.000001

  // Realised R multiple
  const realisedR = pnlNum != null && riskNum != null && riskNum > 0
    ? pnlNum / riskNum : null

  // ── Guards ─────────────────────────────────────────────────────────────────

  if (loading) return (
    <div className="flex items-center gap-2 py-16 text-slate-500 text-sm">
      <Loader2 size={16} className="animate-spin" /> Loading trade…
    </div>
  )

  if (error || !trade) return (
    <div className="py-16 text-center">
      <AlertTriangle size={24} className="text-amber-400 mx-auto mb-3" />
      <p className="text-sm text-slate-300 font-medium mb-1">Trade not found</p>
      <p className="text-xs text-slate-500 mb-4">{error}</p>
      <button type="button" onClick={() => navigate('/trades')}
        className="atd-btn-ghost text-xs">
        ← Back to trades
      </button>
    </div>
  )

  const statusInfo = STATUS_MAP[trade.status] ?? { label: trade.status, cls: 'text-slate-500 bg-surface-700 border-surface-600' }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div>
      {/* Modals */}
      {splitLightbox && (
        <SplitLightbox
          entryUrls={trade.entry_screenshot_urls ?? []}
          closeUrls={trade.close_screenshot_urls ?? []}
          onClose={() => setSplitLightbox(null)}
        />
      )}
      {showCloseAll && (
        <CloseAllModal
          trade={trade}
          onClose={() => setShowCloseAll(false)}
          onSuccess={(updated) => { setTrade(updated); setShowCloseAll(false); setCloseNotesValue(updated.close_notes ?? '') }}
        />
      )}
      {showEditTrade && !isClosed && (
        <EditTradeModal
          trade={trade}
          strategies={strategies}
          onClose={() => setShowEditTrade(false)}
          onSuccess={(updated) => { setTrade(updated); setShowEditTrade(false) }}
        />
      )}
      {showEditTrade && isClosed && (
        <EditClosedTradeModal
          trade={trade}
          strategies={strategies}
          brokerId={activeProfile?.broker_id ?? null}
          onClose={() => setShowEditTrade(false)}
          onSuccess={(updated) => { setTrade(updated); setShowEditTrade(false) }}
        />
      )}
      {partialTpId !== null && (
        <PartialCloseModal
          trade={trade}
          positionNumber={partialTpId}
          onClose={() => setPartialTpId(null)}
          onSuccess={(updated) => { setTrade(updated); setPartialTpId(null) }}
        />
      )}

      <PageHeader
        icon={trade.direction === 'LONG' ? '📈' : '📉'}
        title={displayPair(trade)}
        subtitle={`#${trade.id} · ${trade.direction} · ${fmtDate(trade.entry_date ?? trade.created_at)}`}
        actions={
          <button type="button" onClick={() => navigate('/trades')} className="atd-btn-ghost">
            <ArrowLeft size={14} /> Back
          </button>
        }
      />

      <div className="max-w-2xl space-y-4 mt-2">

        {/* ── Pending automation fill banner ───────────────────────────── */}
        {trade.automation_enabled && trade.status === 'pending' && (
          <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/40">
            <Loader2 size={14} className="animate-spin text-amber-400 mt-0.5 flex-shrink-0" />
            <div className="text-xs text-amber-300 leading-relaxed">
              <span className="font-semibold">Waiting for LIMIT fill on Kraken.</span>{' '}
              Checking every 15 s — SL/TP will be placed automatically once the entry is filled.
              Do not manually activate this trade.
            </div>
          </div>
        )}

        {/* ── Post-close review nudge banner ──────────────────────────── */}
        {isClosed && !trade.post_trade_review?.reviewed && !bannerDismissed && (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-brand-500/10 border border-brand-500/30">
            <span className="text-xs text-brand-300">
              📋 Trade closed — take 30 seconds to review it?
            </span>
            <div className="flex items-center gap-2 flex-shrink-0">
              <a href="#trade-review" className="text-xs font-medium text-brand-400 hover:text-brand-300 transition-colors">
                Review ↓
              </a>
              <button type="button" onClick={() => setBannerDismissed(true)}
                className="text-[10px] text-slate-500 hover:text-slate-400 transition-colors">
                Later
              </button>
            </div>
          </div>
        )}
        <div className="bg-surface-800 rounded-xl border border-surface-700 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className={cn('px-2.5 py-1 rounded-lg border text-xs font-semibold', statusInfo.cls)}>
                {statusInfo.label}
              </span>
              <span className="text-xs text-slate-500">
                {trade.order_type === 'LIMIT' && <span className="text-yellow-400/70 font-mono mr-1">LIMIT</span>}
                {trade.direction === 'LONG'
                  ? <TrendingUp size={12} className="inline text-emerald-400 mr-0.5" />
                  : <TrendingDown size={12} className="inline text-red-400 mr-0.5" />
                }
                {trade.direction}
              </span>
              {trade.session_tag && (
                <span className="text-xs text-slate-600 flex items-center gap-1">
                  <Clock size={10} /> {trade.session_tag}
                </span>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* PENDING actions */}
              {isPending && (
                <>
                  <button type="button" onClick={() => void handleActivate()} disabled={activating}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-xs text-emerald-300 font-medium hover:bg-emerald-600/30 transition-colors disabled:opacity-40">
                    {activating ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
                    Activate
                  </button>
                  <button type="button" onClick={() => void handleCancel()} disabled={cancelling}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-700 border border-surface-600 text-xs text-slate-400 hover:text-red-400 hover:border-red-500/40 transition-colors disabled:opacity-40">
                    {cancelling ? <Loader2 size={11} className="animate-spin" /> : <X size={11} />}
                    Cancel order
                  </button>
                </>
              )}

              {/* OPEN / PARTIAL actions */}
              {isActive && (
                <>
                  {trade.automation_enabled ? (
                    // Automated trade — close is handled by Kraken automation panel
                    <AutomatedCloseButton tradeId={trade.id} onSuccess={(updated) => setTrade(updated)} />
                  ) : (
                    <button type="button" onClick={() => setShowCloseAll(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 border border-emerald-500/40 text-xs text-emerald-300 font-medium hover:bg-emerald-600/30 transition-colors">
                      <CheckCircle2 size={11} />
                      Close all
                    </button>
                  )}

                  {!isAtBe && !confirmBe && (
                    <button type="button" onClick={() => setConfirmBe(true)} disabled={movingBe}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 font-medium hover:bg-amber-500/20 transition-colors disabled:opacity-40"
                      title="Move stop-loss to entry price — risk becomes 0">
                      <ShieldCheck size={11} />
                      Move to BE
                    </button>
                  )}
                  {isAtBe && (
                    <span className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-400/70 font-medium">
                      <ShieldCheck size={10} />
                      At BE — risk 0
                    </span>
                  )}
                </>
              )}

              {/* Edit — available for every non-cancelled status (closed → corrections modal) */}
              {!isReadOnly && (
                <button type="button" onClick={() => setShowEditTrade(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-700 border border-surface-600 text-xs text-slate-400 hover:text-brand-300 hover:border-brand-500/40 transition-colors"
                  title={isClosed ? 'Edit strategies, PnL, dates, pair, direction' : 'Edit stop-loss, strategies, timeframe, confidence'}>
                  <SlidersHorizontal size={11} />
                  Edit
                </button>
              )}

              {/* Delete (all statuses — dangerous) */}
              <button type="button" onClick={() => void handleDelete()} disabled={deleting}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-700 border border-surface-600 text-xs text-slate-600 hover:text-red-400 hover:border-red-500/30 transition-colors disabled:opacity-40"
                title="Permanently delete this trade">
                {deleting ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
              </button>
            </div>
          </div>

          {/* ── Inline BE confirm ──────────────────────────────────────── */}
          {confirmBe && (
            <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} className="text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-amber-300">Move SL to breakeven?</p>
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    SL → <span className="font-mono text-slate-300">{fmt(trade.entry_price, 4)}</span>
                    &nbsp;· current risk becomes <span className="font-mono text-emerald-400">0</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setConfirmBe(false)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-surface-600 text-xs text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
                  <ShieldOff size={10} />
                  Cancel
                </button>
                <button type="button" onClick={() => void handleBreakeven()} disabled={movingBe}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-xs text-amber-300 font-semibold hover:bg-amber-500/30 transition-colors disabled:opacity-40">
                  {movingBe ? <Loader2 size={10} className="animate-spin" /> : <ShieldCheck size={10} />}
                  Confirm
                </button>
              </div>
            </div>
          )}

          {/* ── Action error banner ─────────────────────────────────────── */}
          {actionError && (
            <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[11px] text-red-400 flex items-center gap-1.5">
                <AlertTriangle size={11} /> {actionError}
              </span>
              <button type="button" onClick={() => setActionError(null)} className="text-slate-600 hover:text-slate-400">
                <X size={11} />
              </button>
            </div>
          )}
        </div>

        {/* ── P&L banner (closed trades) ───────────────────────────────── */}
        {isClosed && pnlNum !== null && (
          <div className={cn(
            'rounded-xl border p-4 flex items-center justify-between gap-4',
            pnlNum >= 0
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : 'bg-red-500/10 border-red-500/30',
          )}>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-medium mb-0.5">
                Realised P&L
              </p>
              <p className={cn('text-2xl font-mono font-bold', pnlNum >= 0 ? 'text-emerald-300' : 'text-red-400')}>
                {pnlNum >= 0 ? '+' : ''}{fmt(pnlNum)}
              </p>
            </div>
            {realisedR !== null && (
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-slate-500 font-medium mb-0.5">R multiple</p>
                <p className={cn('text-xl font-mono font-bold', realisedR >= 0 ? 'text-emerald-300' : 'text-red-400')}>
                  {realisedR >= 0 ? '+' : ''}{realisedR.toFixed(2)}R
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  1R = {fmt(riskNum)} — risk staked
                </p>
              </div>
            )}
          </div>
        )}

        {/* ── Trade details ────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 gap-4">
          <Section title="📍 Prices">
            <InfoRow label="Entry price"     value={fmt(trade.entry_price, 4)} />
            <InfoRow label="Stop loss"       value={fmt(trade.stop_loss, 4)}   accent="red" />
            {trade.exit_price != null && (
              <InfoRow
                label="Exit price"
                value={fmt(trade.exit_price, 4)}
                accent={trade.realized_pnl != null && parseFloat(trade.realized_pnl) < 0 ? 'red' : 'green'}
              />
            )}
            {slDist != null && <InfoRow label="SL distance" value={`${fmt(slDist, 4)} (${fmt(slPct, 2)}%)`} />}
            {trade.pnl_source === 'kraken' && (
              <>
                <InfoRow label="Fees (Kraken)"    value={`${fmt(trade.fees_paid ?? '0', 2)} USD`} />
                <InfoRow label="Funding (Kraken)" value={`${fmt(trade.funding_paid ?? '0', 2)} USD`} />
                <InfoRow label="Net P&L (Kraken)" value={`${fmt(trade.realized_pnl ?? '0', 2)} USD`}
                  accent={trade.realized_pnl != null && parseFloat(trade.realized_pnl) < 0 ? 'red' : 'green'} />
              </>
            )}
            <InfoRow label="Direction"
              value={trade.direction}
              accent={trade.direction === 'LONG' ? 'green' : 'red'} />
            {trade.size_info != null && (() => {
              const si = trade.size_info
              const isCrypto = si.market_type === 'Crypto'
              return (
                <>
                  <InfoRow
                    label={isCrypto ? 'Quantity' : 'Lots'}
                    value={isCrypto
                      ? parseFloat(si.units_or_lots).toFixed(6)
                      : parseFloat(si.units_or_lots).toFixed(2)}
                  />
                  {si.notional != null && (
                    <InfoRow
                      label="Position size"
                      value={`${fmt(si.notional)} USD`}
                    />
                  )}
                  {si.leverage != null && (
                    <InfoRow label="Leverage" value={`${si.leverage}x`} accent="amber" />
                  )}
                  {si.margin_required != null && (
                    <InfoRow
                      label="Margin"
                      value={`${fmt(si.margin_required)} USD`}
                      accent={si.margin_warning ? 'red' : 'amber'}
                    />
                  )}
                  {si.liq_price != null && (
                    <InfoRow
                      label="Liq. price (est.)"
                      value={fmtPrice(si.liq_price)}
                      accent="red"
                    />
                  )}
                </>
              )
            })()}
          </Section>

          <Section title="⚠️ Risk">
            <InfoRow label="Initial risk"     value={`${fmt(trade.risk_amount)}`} accent="red" />
            {trade.current_risk != null && (
              <InfoRow
                label="Current risk"
                value={`${fmt(trade.current_risk)}`}
                accent={parseFloat(trade.current_risk) === 0 ? 'green' : 'amber'}
              />
            )}
            {isAtBe && (
              <InfoRow label="BE status" value={<span className="flex items-center gap-1"><ShieldCheck size={10} /> At breakeven</span>} accent="green" />
            )}
            <InfoRow label="Order type"      value={trade.order_type} />
            <InfoRow label="Asset class"     value={trade.asset_class} />
            {trade.analyzed_timeframe && (
              <InfoRow label="Timeframe"     value={trade.analyzed_timeframe} />
            )}
            {trade.confidence_score != null && (
              <InfoRow label="Confidence"    value={`${trade.confidence_score}/10`} />
            )}
          </Section>
        </div>

        {/* ── Entry Context (dynamic_risk_snapshot) ────────────────────── */}
        {trade.dynamic_risk_snapshot != null && (() => {
          const snap = trade.dynamic_risk_snapshot as {
            multiplier?: number
            adjusted_risk_pct?: number
            adjusted_risk_amount?: number
            budget_remaining_pct?: number
            criteria?: { name: string; enabled: boolean; value_label: string; factor?: number }[]
            pair_vi_score?: number | null
            pair_vi_ema_score?: number | null
            pair_vi_ema_signal?: string | null
            market_vi_score?: number | null
          }

          const EMA_SIGNAL_DISPLAY: Record<string, { label: string; color: string; symbol: string }> = {
            above_all:                   { label: 'Above All',   color: '#10b981', symbol: '▲' },
            below_all:                   { label: 'Below All',   color: '#ef4444', symbol: '▼' },
            breakout_up:                 { label: 'Breakout ↑',  color: '#0ea5e9', symbol: '🚀' },
            breakdown_down:              { label: 'Breakdown ↓', color: '#f97316', symbol: '💥' },
            retest_after_breakout_up:    { label: 'Retest ↑ ✓',  color: '#facc15', symbol: '🎯' },
            retest_after_breakdown_down: { label: 'Retest ↓ ✓',  color: '#fb923c', symbol: '🎯' },
            retest_up:                   { label: 'Retest ↑',    color: '#a855f7', symbol: '🔄' },
            retest_down:                 { label: 'Retest ↓',    color: '#c084fc', symbol: '🔁' },
            mixed:                       { label: 'Mixed',       color: '#71717a', symbol: '∿' },
          }
          const criteria = (snap.criteria ?? []).filter(c => c.enabled)

          const CRITERION_LABELS: Record<string, string> = {
            market_vi:    'Market VI',
            pair_vi:      'Asset VI',
            ma_direction: 'MA Direction',
            strategy_wr:  'Strategy WR',
            confidence:   'Confidence',
          }

          const CRITERION_ICONS: Record<string, string> = {
            market_vi:    '🌍',
            pair_vi:      '📊',
            ma_direction: '🧭',
            strategy_wr:  '🎯',
            confidence:   '💪',
          }

          function criterionAccent(name: string, label: string): 'green' | 'red' | 'amber' | undefined {
            if (name === 'ma_direction') {
              const v = label.toLowerCase()
              if (v.startsWith('aligned')) return 'green'
              if (v.startsWith('partial')) return 'amber'
              if (v.startsWith('opposed') || v.startsWith('against')) return 'red'
              return undefined
            }
            if (name === 'market_vi' || name === 'pair_vi') {
              const v = label.toUpperCase()
              if (v === 'CALM' || v === 'NORMAL' || v === 'LOW' || v === 'TRENDING') return 'green'
              if (v === 'ACTIVE' || v === 'MODERATE') return 'amber'
              if (v === 'VOLATILE' || v === 'HIGH' || v === 'EXTREME') return 'red'
            }
            if (name === 'strategy_wr') {
              const num = parseFloat(label)
              if (!isNaN(num)) return num >= 60 ? 'green' : num >= 45 ? 'amber' : 'red'
            }
            if (name === 'confidence') {
              const num = parseFloat(label)
              if (!isNaN(num)) return num >= 7 ? 'green' : num >= 5 ? 'amber' : 'red'
            }
            return undefined
          }

          const pillClass = (accent?: 'green' | 'red' | 'amber') =>
            accent === 'green' ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300' :
            accent === 'red'   ? 'bg-red-500/15 border-red-500/30 text-red-300' :
            accent === 'amber' ? 'bg-amber-500/15 border-amber-500/30 text-amber-300' :
            'bg-surface-600/40 border-surface-500/40 text-slate-300'

          const multNum = snap.multiplier ?? 1
          const multAccent = multNum > 1 ? 'text-emerald-400' : multNum < 1 ? 'text-amber-400' : 'text-slate-200'

          const hasStats = snap.multiplier != null || snap.adjusted_risk_pct != null || snap.budget_remaining_pct != null

          return (
            <div className="bg-surface-800 rounded-xl border border-surface-700 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-surface-700/50 flex items-center gap-2">
                <span className="text-base leading-none">📊</span>
                <span className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold">Entry Context</span>
                {criteria.length > 0 && (
                  <span className="ml-auto text-[9px] font-mono bg-surface-600/50 text-slate-500 px-1.5 py-0.5 rounded-full border border-surface-600/70">
                    {criteria.length} signals
                  </span>
                )}
              </div>

              {/* ── Criteria chips ── */}
              {criteria.length > 0 && (
                <div className="px-4 pt-3 pb-2 grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {criteria.map(c => {
                    const accent = criterionAccent(c.name, c.value_label)
                    return (
                      <div key={c.name} className="flex flex-col gap-2 rounded-xl bg-surface-700/30 border border-surface-600/40 px-3 py-2.5">
                        {/* Header: icon + label + optional factor */}
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm leading-none">{CRITERION_ICONS[c.name] ?? '•'}</span>
                          <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-widest truncate">
                            {CRITERION_LABELS[c.name] ?? c.name}
                          </span>
                          {c.factor != null && c.factor !== 1 && (
                            <span className={cn(
                              'ml-auto text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-full',
                              c.factor > 1 ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
                            )}>
                              ×{c.factor.toFixed(1)}
                            </span>
                          )}
                        </div>
                        {/* Value pill + optional VI score */}
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span className={cn(
                            'text-[11px] font-semibold px-2 py-0.5 rounded-full border leading-snug',
                            pillClass(accent)
                          )}>
                            {c.value_label}
                          </span>
                          {c.name === 'pair_vi' && snap.pair_vi_score != null && (
                            <span className="text-[10px] font-mono text-slate-500">
                              {Math.round(snap.pair_vi_score)}/100
                            </span>
                          )}
                          {c.name === 'market_vi' && snap.market_vi_score != null && (
                            <span className="text-[10px] font-mono text-slate-500">
                              {Math.round(snap.market_vi_score)}/100
                            </span>
                          )}
                        </div>
                        {/* EMA signal pill — pair_vi only */}
                        {c.name === 'pair_vi' && snap.pair_vi_ema_signal && (() => {
                          const sig = snap.pair_vi_ema_signal as string
                          const ema = EMA_SIGNAL_DISPLAY[sig] ?? EMA_SIGNAL_DISPLAY.mixed
                          const emaPct = snap.pair_vi_ema_score != null
                            ? Math.round(snap.pair_vi_ema_score * 100)
                            : null
                          return (
                            <span
                              className="text-[10px] font-semibold px-2 py-0.5 rounded-full border leading-snug w-fit"
                              style={{
                                color: ema.color,
                                borderColor: `${ema.color}40`,
                                backgroundColor: `${ema.color}18`,
                              }}
                            >
                              {ema.symbol} {ema.label}
                              {emaPct != null && (
                                <span className="font-mono font-normal ml-1 opacity-70">{emaPct}%</span>
                              )}
                            </span>
                          )
                        })()}
                      </div>
                    )
                  })}
                </div>
              )}

              {/* ── Stats row ── */}
              {hasStats && (
                <div className={cn(
                  'grid divide-x divide-surface-700/60 border-t border-surface-700/50 mt-2',
                  [snap.multiplier, snap.adjusted_risk_pct, snap.budget_remaining_pct].filter(v => v != null).length === 3
                    ? 'grid-cols-3' : 'grid-cols-2'
                )}>
                  {snap.multiplier != null && (
                    <div className="flex flex-col items-center py-3 px-2 gap-0.5">
                      <span className={cn('text-base font-mono font-bold', multAccent)}>{multNum.toFixed(2)}×</span>
                      <span className="text-[9px] uppercase tracking-wider text-slate-500">Risk mult.</span>
                    </div>
                  )}
                  {snap.adjusted_risk_pct != null && snap.adjusted_risk_amount != null && (
                    <div className="flex flex-col items-center py-3 px-2 gap-0.5">
                      <span className="text-base font-mono font-bold text-slate-200">{snap.adjusted_risk_pct.toFixed(2)}%</span>
                      <span className="text-[10px] font-mono text-slate-400">{fmt(snap.adjusted_risk_amount)} USD</span>
                      <span className="text-[9px] uppercase tracking-wider text-slate-500">Adj. risk</span>
                    </div>
                  )}
                  {snap.budget_remaining_pct != null && (
                    <div className="flex flex-col items-center py-3 px-2 gap-0.5">
                      <span className={cn('text-base font-mono font-bold',
                        snap.budget_remaining_pct <= 0.5 ? 'text-red-400' :
                        snap.budget_remaining_pct <= 1.5 ? 'text-amber-400' :
                        'text-emerald-400'
                      )}>
                        {snap.budget_remaining_pct.toFixed(2)}%
                      </span>
                      <span className="text-[9px] uppercase tracking-wider text-slate-500">Budget left</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        })()}

        {/* ── TP Positions ─────────────────────────────────────────────── */}
        <div className="bg-surface-800 rounded-xl border border-surface-700 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPositions((v) => !v)}
            className="w-full flex items-center justify-between px-5 py-3.5 border-b border-surface-700/50 hover:bg-surface-700/20 transition-colors"
          >
            <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              Take-Profit Positions ({trade.positions.length})
            </span>
            {showPositions ? <ChevronUp size={14} className="text-slate-600" /> : <ChevronDown size={14} className="text-slate-600" />}
          </button>

          {showPositions && (() => {
            // Detect a full early exit: all non-runner closed positions have tp_hit=false
            const nonRunnerClosed = trade.positions.filter(
              (p) => !p.is_runner && (p.status === 'closed' || p.status === 'partial')
            )
            const isFullEarlyExit =
              nonRunnerClosed.length > 0 && nonRunnerClosed.every((p) => p.tp_hit === false)
            const earlyExitPrice = isFullEarlyExit
              ? nonRunnerClosed[0].exit_price
              : null
            // Sum ALL closed positions (including runner) — runner PnL is real even on early exit
            const allClosed = trade.positions.filter(
              (p) => p.status === 'closed' || p.status === 'partial'
            )
            const totalEarlyPnl = isFullEarlyExit
              ? allClosed.reduce((sum, p) => sum + parseFloat(p.realized_pnl ?? '0'), 0)
              : null

            return (
            <div className="divide-y divide-surface-700/50">
              {trade.positions.map((pos) => {
                const posNum     = pos.position_number
                const isRunner   = pos.is_runner === true
                const tpNum      = parseFloat(pos.take_profit_price ?? '0')
                const entryP     = parseFloat(trade.entry_price)
                const slP        = parseFloat(trade.initial_stop_loss ?? trade.stop_loss)
                const slDistP    = Math.abs(entryP - slP)
                const tpDistP    = Math.abs(tpNum - entryP)
                const rr         = (!isRunner && slDistP > 0) ? tpDistP / slDistP : null
                const isOpen     = pos.status === 'open'
                const isClosed   = pos.status === 'closed' || pos.status === 'partial'
                // True TP hit: position was closed at its take_profit_price
                const isHit      = isClosed && pos.tp_hit === true
                // Early exit: position was closed before reaching TP (full_close / manual)
                const isEarlyExit = isClosed && pos.tp_hit === false
                const canClose   = isActive && isOpen && !isRunner  // runner closed by automation only
                const lotPct     = parseFloat(pos.lot_percentage)
                const totalUnits = slDistP > 0 ? parseFloat(trade.risk_amount) / slDistP : 0
                const posUnits   = totalUnits * (lotPct / 100)
                const trailingPct = trade.runner_trailing_pct ? parseFloat(trade.runner_trailing_pct) : 5
                const runnerActive = trade.runner_activated_at != null

                return (
                  <div key={pos.id} className={cn('px-5 py-3', isClosed && 'opacity-60')}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className={cn(
                          'shrink-0 w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold border',
                          isRunner
                            ? (runnerActive
                              ? 'bg-amber-500/20 border-amber-500/40 text-amber-400'
                              : 'bg-slate-700/40 border-slate-600/40 text-slate-400')
                            : isHit      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                            : isEarlyExit ? 'bg-amber-500/15 border-amber-500/30 text-amber-500/70'
                            : isOpen     ? 'bg-brand-500/20 border-brand-500/40 text-brand-300'
                            : 'bg-surface-700 border-surface-600 text-slate-500',
                        )}>
                          {isRunner ? '🚀' : posNum}
                        </span>
                        <div className="min-w-0">
                          {isRunner ? (
                            <p className="text-xs font-mono font-medium text-amber-300/90">
                              Trailing {trailingPct}%
                            </p>
                          ) : (
                            <p className="text-xs font-mono font-medium text-slate-200">{fmt(pos.take_profit_price, 4)}</p>
                          )}
                          <p className="text-[10px] text-slate-500">
                            {lotPct}% · {isRunner ? '∞R' : rr != null ? `${rr.toFixed(2)}R` : '—'}
                            {isRunner && !runnerActive && <span className="ml-1.5 text-slate-600">⏳ waiting for previous TPs</span>}
                            {isRunner && runnerActive && <span className="ml-1.5 text-amber-400/80">● active</span>}
                            {!isRunner && isHit && pos.exit_price && (
                              <span className="text-emerald-400 ml-1.5">✓ {fmt(pos.exit_price, 4)}</span>
                            )}
                            {isRunner && isClosed && runnerActive && pos.exit_price && (
                              <span className="text-amber-400/70 ml-1.5">→ {fmt(pos.exit_price, 4)}</span>
                            )}
                            {!isRunner && isEarlyExit && pos.exit_price && (
                              <span className="text-amber-500/70 ml-1.5">⚡ {fmt(pos.exit_price, 4)} — early exit</span>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {/* Hide per-position P&L when it's a full early exit — shown consolidated below */}
                        {pos.realized_pnl != null && !isFullEarlyExit && (
                          <span className={cn(
                            'text-xs font-mono font-bold',
                            parseFloat(pos.realized_pnl) > 0 ? 'text-emerald-400'
                            : parseFloat(pos.realized_pnl) < 0 ? 'text-red-400'
                            : 'text-amber-400/80',
                          )}>
                            {parseFloat(pos.realized_pnl) > 0 ? '+' : ''}{fmt(pos.realized_pnl)}
                            {parseFloat(pos.realized_pnl) === 0 && <span className="ml-1 text-[9px] opacity-60">(BE)</span>}
                          </span>
                        )}
                        {canClose && (
                          <button
                            type="button"
                            onClick={() => setPartialTpId(pos.position_number)}
                            className="px-2.5 py-1 rounded-lg bg-brand-600/15 border border-brand-500/30 text-[10px] text-brand-400 hover:bg-brand-600/25 transition-colors font-medium"
                          >
                            Book TP{posNum}
                          </button>
                        )}
                        {isRunner && isOpen && !runnerActive && isActive && (
                          <span className="px-2 py-1 rounded-lg bg-slate-700/40 border border-slate-600/30 text-[10px] text-slate-500 font-medium">
                            Auto 🚀
                          </span>
                        )}
                      </div>
                    </div>
                    {totalUnits > 0 && (
                      <div className="ml-9 mt-1 flex items-center gap-3 text-[10px] text-slate-600">
                        <span>Qty: <span className={cn('font-mono', isOpen ? 'text-slate-400' : 'text-slate-500')}>{posUnits.toFixed(6)}</span></span>
                        <span className="text-slate-700">·</span>
                        <span>Alloc: <span className={cn('font-mono', isOpen ? 'text-slate-400' : 'text-slate-500')}>{lotPct}%</span></span>
                        {slDistP === 0 && <span className="text-amber-500/70">⚠ initial SL = entry — qty unavailable</span>}
                      </div>
                    )}
                  </div>
                )
              })}

              {/* Consolidated early exit summary */}
              {isFullEarlyExit && earlyExitPrice != null && totalEarlyPnl != null && (
                <div className="px-5 py-3 flex items-center justify-between gap-3 bg-amber-500/5 border-t border-amber-500/20">
                  <div className="flex items-center gap-2 text-[11px] text-amber-400/80">
                    <span>⚡</span>
                    <span className="font-mono">Early exit @ {fmt(earlyExitPrice, 4)}</span>
                    <span className="text-slate-600">— no TP reached</span>
                  </div>
                  <span className={cn(
                    'text-sm font-mono font-bold',
                    totalEarlyPnl > 0 ? 'text-emerald-400'
                    : totalEarlyPnl < 0 ? 'text-red-400'
                    : 'text-amber-400/80',
                  )}>
                    {totalEarlyPnl > 0 ? '+' : ''}{totalEarlyPnl.toFixed(2)}
                    {totalEarlyPnl === 0 && <span className="ml-1 text-[10px] opacity-60">(BE)</span>}
                  </span>
                </div>
              )}
            </div>
            )
          })()}
        </div>

        {/* ── Entry notes + screenshots ────────────────────────────────── */}
        <div className="bg-surface-800 rounded-xl border border-surface-700 p-5 space-y-3">
          {/* Notes header */}
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">📝 Entry notes</p>
            {!isClosed && !isReadOnly && !editingNotes && (
              <button type="button" onClick={() => setEditingNotes(true)}
                className="flex items-center gap-1 text-[10px] text-slate-500 hover:text-brand-400 transition-colors">
                <Edit3 size={10} /> Edit
              </button>
            )}
          </div>
          {editingNotes ? (
            <div className="space-y-2">
              <textarea
                value={notesValue}
                onChange={(e) => setNotesValue(e.target.value)}
                rows={4}
                className={cn(inputCls, 'resize-none text-xs')}
                placeholder="Setup rationale, confluences, market context…"
              />
              <div className="flex gap-2">
                <button type="button" onClick={() => { setEditingNotes(false); setNotesValue(trade.notes ?? '') }}
                  className="flex-1 py-1.5 rounded-lg border border-surface-600 text-xs text-slate-400 hover:text-slate-200 hover:bg-surface-700 transition-colors">
                  Discard
                </button>
                <button type="button" onClick={() => void handleSaveNotes()} disabled={savingNotes}
                  className="flex-1 py-1.5 rounded-lg bg-brand-600/20 border border-brand-500/40 text-xs text-brand-300 font-medium hover:bg-brand-600/30 transition-colors disabled:opacity-40 flex items-center justify-center gap-1.5">
                  {savingNotes ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                  Save
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">
              {trade.notes || <span className="text-slate-600 italic">No entry notes.</span>}
            </p>
          )}

          {/* Entry screenshots */}
          <div className="space-y-1.5 pt-1 border-t border-surface-700/40">
            <p className="text-[10px] uppercase tracking-wider text-slate-600 font-semibold">📸 Entry screenshots</p>
            <SnapshotGallery
              tradeId={trade.id}
              urls={trade.entry_screenshot_urls}
              kind="entry"
              onUpdated={setTrade}
              readOnly={isReadOnly}
              hasOtherSide={(trade.close_screenshot_urls?.length ?? 0) > 0}
              onCompare={(url) => setSplitLightbox({ side: 'entry', url })}
            />
          </div>
        </div>

        {/* ── Post-Trade Review (merged: outcome + tags + review note + close notes + close screenshots) */}
        <div id="trade-review" className="bg-surface-800 rounded-xl border border-surface-700 p-5">
          <TradeReviewPanel
            trade={trade}
            profileId={trade.profile_id}
            strategies={
              (trade.strategy_ids ?? []).reduce<StrategyRef[]>((acc, sid) => {
                const s = strategyMap.get(sid)
                if (s) acc.push({ id: s.id, name: s.name, emoji: s.emoji ?? null })
                return acc
              }, [])
            }
            onUpdated={(updated) => {
              setTrade(updated)
              // Do NOT reset closeNotesValue here — it is owned by user input
              // and saved explicitly via handleSaveCloseNotes.
              // Resetting would erase unsaved notes when a tag auto-save fires.
            }}
            closeNotes={closeNotesValue}
            onCloseNotesChange={setCloseNotesValue}
            onCloseNotesSave={handleSaveCloseNotes}
            savingCloseNotes={savingCloseNotes}
            renderCloseScreenshots={() => (
              <SnapshotGallery
                tradeId={trade.id}
                urls={trade.close_screenshot_urls}
                kind="close"
                onUpdated={(updated) => { setTrade(updated); setCloseNotesValue(updated.close_notes ?? '') }}
                readOnly={isReadOnly}
                hasOtherSide={(trade.entry_screenshot_urls?.length ?? 0) > 0}
                onCompare={(url) => setSplitLightbox({ side: 'close', url })}
              />
            )}
          />
        </div>

        {/* ── Kraken Execution ─────────────────────────────────────────── */}
        <KrakenOrdersPanel
          tradeId={trade.id}
          tradeStatus={trade.status}
          automationEnabled={trade.automation_enabled}
          onTradeUpdated={async () => {
            const updated = await tradesApi.get(trade.id)
            setTrade(updated)
          }}
        />

        {/* ── Metadata ────────────────────────────────────────────────── */}
        <Section title="🗓 Metadata">
          <InfoRow label="Created"     value={fmtDate(trade.created_at)} />
          <InfoRow label="Updated"     value={fmtDate(trade.updated_at)} />
          {trade.closed_at && <InfoRow label="Closed" value={fmtDate(trade.closed_at)} />}
          {trade.session_tag && <InfoRow label="Session" value={trade.session_tag} />}
          {trade.strategy_ids && trade.strategy_ids.length > 0 && (
              <InfoRow
                label="Strategies"
                value={
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {trade.strategy_ids.map((sid) => {
                      const s = strategyMap.get(sid)
                      return (
                        <span key={sid}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded
                            bg-brand-600/15 border border-brand-500/30 text-[10px] font-medium text-brand-300 whitespace-nowrap">
                          {s?.emoji && <span>{s.emoji}</span>}
                          {s?.name ?? `#${sid}`}
                        </span>
                      )
                    })}
                  </div>
                }
              />
            )}
        </Section>

        {/* ── Manual corrections (closed trades) ─────────────────────── */}
        {trade.edit_history && trade.edit_history.length > 0 && (
          <Section title="🛠 Edit history">
            {[...trade.edit_history].reverse().map((e, i) => (
              <InfoRow
                key={`${e.at}-${i}`}
                label={`${fmtDate(e.at)} · ${e.field}`}
                value={
                  <span className="text-[11px] font-mono text-slate-300">
                    {JSON.stringify(e.old)} → {JSON.stringify(e.new)}
                    {e.reason && <span className="font-sans text-slate-500"> — {e.reason}</span>}
                  </span>
                }
              />
            ))}
          </Section>
        )}

      </div>
    </div>
  )
}
