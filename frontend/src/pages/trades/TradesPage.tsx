// ── Trade Journal page ─────────────────────────────────────────────────────
import { useEffect, useState, useCallback, useMemo } from 'react'
import { Plus, Filter, Download, X, Loader2, RefreshCw, CheckCircle2, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Badge } from '../../components/ui/Badge'
import { StatCard } from '../../components/ui/StatCard'
import { useProfile } from '../../context/ProfileContext'
import { tradesApi, strategiesApi, investmentApi } from '../../lib/api'
import { cn } from '../../lib/cn'
import { QuickStrategyEdit } from '../../components/trades/QuickStrategyEdit'
import { RiskCockpit } from '../../components/trades/RiskCockpit'
import type { TradeListItem, Strategy, SpotTradeOut, SpotTradeClose } from '../../types/api'

// ── Status badge ──────────────────────────────────────────────────────────
function StatusBadge({
  status, orderType, isBe, isAutomated,
}: {
  status: string
  orderType?: string
  isBe?: boolean
  isAutomated?: boolean
}) {
  const map: Record<string, { label: string; className: string }> = {
    pending:   { label: '⏳ Pending',   className: 'text-yellow-300 bg-yellow-500/10 border border-yellow-500/30' },
    open:      { label: 'Open',         className: 'text-brand-300 bg-brand-600/15 border border-brand-600/30' },
    partial:   { label: 'Partial',      className: 'text-amber-300 bg-amber-500/10 border border-amber-500/30' },
    closed:    { label: 'Closed',       className: 'text-slate-400 bg-surface-700 border border-surface-600' },
    cancelled: { label: 'Cancelled',    className: 'text-slate-600 bg-surface-800 border border-surface-700 line-through' },
  }
  const s = map[status] ?? { label: status, className: 'text-slate-500' }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${s.className}`}>
        {s.label}
        {status === 'pending' && orderType === 'LIMIT' && (
          <span className="text-yellow-600 font-mono">LIMIT</span>
        )}
      </span>
      {isBe && (
        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30">
          BE
        </span>
      )}
      {isAutomated && (
        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium text-violet-300 bg-violet-500/10 border border-violet-500/30">
          ⚡
        </span>
      )}
    </span>
  )
}
// ── Spot trade helpers ────────────────────────────────────────────────────────

function fmt(n: string | number | null | undefined, decimals = 2): string {
  if (n == null) return '—'
  return Number(n).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
}

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })
}

// ── Spot close modal ──────────────────────────────────────────────────────────
// NewSpotTradeModal removed — replaced by /trades/new-spot (NewSpotTradePage)

interface SpotCloseModalProps {
  trade: SpotTradeOut
  profileId: number
  onClose: () => void
  onSaved: () => void
}

function SpotCloseModal({ trade, profileId, onClose, onSaved }: SpotCloseModalProps) {
  const [exitPrice, setExitPrice] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pnl = exitPrice
    ? (Number(exitPrice) - Number(trade.entry_price)) * Number(trade.quantity)
    : null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload: SpotTradeClose = { exit_price: exitPrice }
      await investmentApi.closeTrade(profileId, trade.id, payload)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-sm max-h-[90vh] overflow-y-auto overscroll-contain bg-surface-800 rounded-2xl border border-surface-700 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-surface-700">
          <h2 className="text-sm font-semibold text-slate-100">Close {trade.pair}</h2>
          <button type="button" onClick={onClose} className="text-slate-500 hover:text-slate-200 transition-colors p-1 rounded">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2 text-xs text-red-400">{error}</div>
          )}
          <div className="rounded-lg bg-surface-700/50 border border-surface-600 px-3 py-2 space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-slate-500">Entry price</span>
              <span className="font-mono text-slate-300">{fmt(trade.entry_price)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-500">Quantity</span>
              <span className="font-mono text-slate-300">{fmt(trade.quantity, 6)}</span>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">Exit price *</label>
            <input required type="number" step="any" min="0.000001"
              value={exitPrice} onChange={(e) => setExitPrice(e.target.value)}
              placeholder="0.00" autoFocus
              className="w-full bg-surface-700 border border-surface-600 rounded-lg px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-brand-500/50" />
          </div>
          {pnl != null && (
            <div className={cn(
              'rounded-lg border px-3 py-2 flex items-center justify-between',
              pnl >= 0 ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-red-500/10 border-red-500/30',
            )}>
              <span className="text-xs text-slate-500">Estimated P&L</span>
              <span className={cn('text-sm font-mono font-semibold', pnl >= 0 ? 'text-emerald-400' : 'text-red-400')}>
                {pnl >= 0 ? '+' : ''}{fmt(pnl)}
              </span>
            </div>
          )}
          <div className="flex items-center gap-3 pt-1">
            <button type="button" onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border border-surface-600 bg-surface-700 text-sm text-slate-400 hover:text-slate-200 transition-colors">
              Cancel
            </button>
            <button type="submit" disabled={saving}
              className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium transition-colors disabled:opacity-50 flex items-center justify-center gap-2">
              {saving ? <Loader2 size={14} className="animate-spin" /> : null}
              Close position
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
// ── Derived KPIs ──────────────────────────────────────────────────────────
function deriveKPIs(trades: TradeListItem[], beThreshold: number) {
  const closed   = trades.filter((t) => t.status === 'closed')
  const openList = trades.filter((t) => t.status === 'open' || t.status === 'partial')

  // Apply BE filter: exclude trades where |realized_pnl / risk_amount| < beThreshold
  const scoredClosed = closed.filter((t) => {
    const risk = parseFloat(t.risk_amount ?? '0')
    if (risk <= 0) return true  // no risk_amount → always count
    return Math.abs(parseFloat(t.realized_pnl ?? '0') / risk) >= beThreshold
  })

  const wins     = scoredClosed.filter((t) => t.realized_pnl && parseFloat(t.realized_pnl) > 0)
  const winRate  = scoredClosed.length >= 5
    ? `${((wins.length / scoredClosed.length) * 100).toFixed(1)}%`
    : '—'
  // Total P&L = sum of realized_pnl (closed) + booked_pnl (partial positions already taken)
  const totalPnl = trades.reduce((acc, t) => {
    if (t.status === 'closed') return acc + parseFloat(t.realized_pnl ?? '0')
    if (t.booked_pnl) return acc + parseFloat(t.booked_pnl)
    return acc
  }, 0)
  const hasPnl = closed.length > 0 || trades.some((t) => t.booked_pnl)
  const sign = totalPnl >= 0 ? '+' : ''

  // Avg R:R — average R multiple of WINNING trades (BE excluded, losses are not a "reward").
  // Expectancy (mean R over wins + losses) is kept as secondary info.
  const toR = (t: TradeListItem): number | null => {
    const pnl  = parseFloat(t.realized_pnl ?? '0')
    const risk = parseFloat(t.risk_amount  ?? '0')
    return risk > 0 ? pnl / risk : null
  }
  const winRs = wins.map(toR).filter((r): r is number => r !== null)
  const allRs = scoredClosed.map(toR).filter((r): r is number => r !== null)
  const avgRR     = winRs.length > 0 ? winRs.reduce((a, b) => a + b, 0) / winRs.length : null
  const expectancy = allRs.length > 0 ? allRs.reduce((a, b) => a + b, 0) / allRs.length : null
  const avgRRStr  = avgRR != null ? `+${avgRR.toFixed(2)}R` : '—'
  const avgRRPos  = avgRR != null ? true : null
  const beCount   = closed.length - scoredClosed.length
  const avgRRSub  = winRs.length > 0
    ? `${winRs.length} win${winRs.length > 1 ? 's' : ''} / ${scoredClosed.length} closed${beCount > 0 ? ` (${beCount} BE excl.)` : ''}${expectancy != null ? ` · expectancy ${expectancy >= 0 ? '+' : ''}${expectancy.toFixed(2)}R` : ''}`
    : closed.length > 0 ? 'No winning trades yet' : 'No closed trades'

  return {
    total:       trades.length,
    openCount:   openList.length,
    winRate,
    winRateSub:  scoredClosed.length < 5
      ? 'Min 5 closed trades'
      : `${wins.length}/${scoredClosed.length} wins${beCount > 0 ? ` (${beCount} BE excl.)` : ''}`,
    totalPnl:    hasPnl ? `${sign}$${totalPnl.toFixed(2)}` : '—',
    totalPnlPos: totalPnl >= 0,
    avgRR, avgRRStr, avgRRPos, avgRRSub,
  }
}

export function TradesPage() {
  const navigate = useNavigate()
  const { activeProfile } = useProfile()
  const isSpot = activeProfile?.account_type === 'spot'

  const [trades, setTrades]         = useState<TradeListItem[]>([])
  const [loading, setLoading]       = useState(false)
  const [error, setError]           = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<number | null>(null)
  const [activating, setActivating] = useState<number | null>(null)
  const [strategies,       setStrategies]       = useState<Strategy[]>([])
  const [spotTrades,        setSpotTrades]        = useState<SpotTradeOut[]>([])
  const [closingSpotTrade,  setClosingSpotTrade]  = useState<SpotTradeOut | null>(null)
  const [cancellingSpot,    setCancellingSpot]    = useState<number | null>(null)

  const strategyMap = useMemo(
    () => new Map(strategies.map((s) => [s.id, s])),
    [strategies],
  )

  const fetchTrades = useCallback(() => {
    if (!activeProfile) { setTrades([]); setSpotTrades([]); return }
    setLoading(true)
    setError(null)
    if (activeProfile.account_type === 'spot') {
      Promise.all([
        investmentApi.listTrades(activeProfile.id, 'open'),
        investmentApi.listTrades(activeProfile.id, 'closed'),
      ])
        .then(([open, closed]) => setSpotTrades([...open, ...closed]))
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false))
    } else {
      tradesApi
        .list(activeProfile.id)
        .then(setTrades)
        .catch((e: Error) => setError(e.message))
        .finally(() => setLoading(false))
    }
  }, [activeProfile])

  useEffect(() => { fetchTrades() }, [fetchTrades])

  // Load strategies (global + profile) to resolve names in trade rows
  const reloadStrategies = useCallback(() => {
    if (!activeProfile) { setStrategies([]); return }
    strategiesApi.list(activeProfile.id).then(setStrategies).catch(() => setStrategies([]))
  }, [activeProfile])
  useEffect(() => { reloadStrategies() }, [reloadStrategies])

  // After an inline strategy edit: patch the row, refresh strategy win-rate counters
  const handleStrategiesSaved = useCallback((tradeId: number, ids: number[], primaryId: number | null) => {
    setTrades((prev) => prev.map((t) => (t.id === tradeId ? { ...t, strategy_ids: ids, strategy_id: primaryId } : t)))
    reloadStrategies()
  }, [reloadStrategies])

  async function handleCancel(tradeId: number) {
    if (!confirm('Cancel this LIMIT order? It will be marked as cancelled with no capital or win-rate impact.')) return
    setCancelling(tradeId)
    try {
      await tradesApi.cancel(tradeId)
      setTrades((prev) =>
        prev.map((t) => t.id === tradeId ? { ...t, status: 'cancelled' as const } : t)
      )
    } catch (e: unknown) {
      alert(`Cancel failed: ${(e as Error).message}`)
    } finally {
      setCancelling(null)
    }
  }

  async function handleActivate(tradeId: number) {
    if (!confirm('Mark this LIMIT order as triggered? It will become an active trade and reserve capital-risk.')) return
    setActivating(tradeId)
    try {
      await tradesApi.activate(tradeId)
      setTrades((prev) =>
        prev.map((t) => t.id === tradeId ? { ...t, status: 'open' as const } : t)
      )
    } catch (e: unknown) {
      alert(`Activate failed: ${(e as Error).message}`)
    } finally {
      setActivating(null)
    }
  }

  const beThreshold = parseFloat(activeProfile?.min_pnl_pct_for_stats ?? '0')
  const kpis = deriveKPIs(trades, beThreshold)

  // Spot KPIs
  const spotOpen     = spotTrades.filter(t => t.status === 'open').length
  const spotClosed   = spotTrades.filter(t => t.status === 'closed').length
  const spotPnl      = spotTrades.filter(t => t.status === 'closed').reduce((s, t) => s + parseFloat(t.realized_pnl ?? '0'), 0)
  const spotDeployed = spotTrades.filter(t => t.status === 'open').reduce((s, t) => s + parseFloat(t.total_cost ?? '0'), 0)

  async function handleSpotCancel(tradeId: number) {
    if (!activeProfile) return
    if (!confirm('Cancel this spot position? This cannot be undone.')) return
    setCancellingSpot(tradeId)
    try {
      await investmentApi.cancelTrade(activeProfile.id, tradeId)
      setSpotTrades((prev) => prev.filter((t) => t.id !== tradeId))
    } catch (e: unknown) {
      alert(`Cancel failed: ${(e as Error).message}`)
    } finally {
      setCancellingSpot(null)
    }
  }

  return (
    <div>
      <PageHeader
        icon="📒"
        title="Trade Journal"
        subtitle="Log, review, and analyse every trade you take"
        info="Each trade can have multiple take-profit positions (multi-TP). Win rate is only shown after 5+ trades."
        actions={
          <>
            <button
              type="button"
              className="atd-btn-ghost"
              onClick={fetchTrades}
              disabled={loading}
              title="Refresh"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button type="button" className="atd-btn-ghost hidden sm:inline-flex" disabled>
              <Filter size={14} /> Filters
            </button>
            <button type="button" className="atd-btn-ghost hidden sm:inline-flex" disabled>
              <Download size={14} /> Export
            </button>
            <button
              type="button"
              className="atd-btn-primary"
              onClick={() => navigate(isSpot ? '/trades/new-spot' : '/trades/new')}
            >
              <Plus size={14} /> New Trade
            </button>
          </>
        }
      />

      {/* ── Risk cockpit (contracts profiles) ─────────────────────────── */}
      {!isSpot && activeProfile && <RiskCockpit profile={activeProfile} refreshKey={trades} />}

      {/* ── KPIs ──────────────────────────────────────────────────────── */}
      {isSpot ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard label="Open Holdings" value={loading ? '…' : String(spotOpen)} accent="brand"
            info="Number of currently open spot positions." />
          <StatCard label="Closed Trades" value={loading ? '…' : String(spotClosed)}
            info="Total number of closed spot trades." />
          <StatCard
            label="Realized P&L"
            value={loading ? '…' : spotClosed > 0
              ? <span className={spotPnl >= 0 ? 'text-emerald-400' : 'text-red-400'}>{spotPnl >= 0 ? '+' : ''}${spotPnl.toFixed(2)}</span>
              : '—'}
            accent={spotPnl > 0 ? 'bull' : spotPnl < 0 ? 'bear' : 'neutral'}
            info="Total realized P&L across all closed spot trades."
          />
          <StatCard label="Deployed" value={loading ? '…' : spotDeployed > 0 ? `$${spotDeployed.toFixed(0)}` : '—'}
            sub="Open positions cost"
            info="Total capital deployed in currently open spot positions." />
        </div>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard
            label="Total Trades"
            value={loading ? '…' : String(kpis.total)}
            sub={loading ? '' : `${kpis.openCount} open`}
            accent="brand"
            info="Total trades in your journal (open + partial + closed)."
          />
          <StatCard
            label="Win Rate"
            value={loading ? '…' : kpis.winRate}
            sub={loading ? '' : kpis.winRateSub}
            accent="bull"
            info="Win rate across closed trades. Requires at least 5 closed trades to be meaningful."
          />
          <StatCard
            label="Avg R:R"
            value={
              loading ? '…' : kpis.avgRR != null
                ? <span className={kpis.avgRRPos ? 'text-emerald-400' : 'text-red-400'}>{kpis.avgRRStr}</span>
                : '—'
            }
            sub={loading ? '' : kpis.avgRRSub}
            accent={kpis.avgRRPos === true ? 'bull' : kpis.avgRRPos === false ? 'bear' : 'neutral'}
            info="Average R multiple of your winning closed trades (realized P&L ÷ initial risk, break-even trades excluded). The sub-label also shows the expectancy: mean R over wins and losses."
          />
          <StatCard
            label="Total P&L"
            value={loading ? '…' : kpis.totalPnl === '—' ? '—' : (
              <span className={kpis.totalPnlPos ? 'text-emerald-400' : 'text-red-400'}>
                {kpis.totalPnl}
              </span>
            )}
            sub={trades.some((t) => t.booked_pnl) ? 'Closed + partial profits' : 'Closed trades only'}
            accent={kpis.totalPnl.startsWith('-') ? 'bear' : kpis.totalPnl === '—' ? 'neutral' : 'bull'}
            info="Sum of P&L for all closed trades + booked profits from partially closed trades (TP1 hit). Win Rate and Avg R:R update only on full close."
          />
        </div>
      )}

      {/* ── Error state ───────────────────────────────────────────────── */}
      {error && (
        <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          ⚠️ {error}
        </div>
      )}

      {/* ── No active profile ─────────────────────────────────────────── */}
      {!activeProfile && !loading && (
        <div className="rounded-xl bg-surface-800 border border-surface-700 p-10 text-center text-slate-500 text-sm">
          Select or create a profile to view your trades.
        </div>
      )}

      {/* ── Spot trade table ──────────────────────────────────────────── */}
      {isSpot && activeProfile && (
        <div className="rounded-xl bg-surface-800 border border-surface-700 overflow-hidden mb-6">
          <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
            <span className="text-sm font-medium text-slate-400">
              Spot positions
              {!loading && spotTrades.length > 0 && (
                <span className="ml-2 text-xs text-slate-600">({spotTrades.length})</span>
              )}
            </span>
            {loading
              ? <Loader2 size={14} className="animate-spin text-slate-600" />
              : spotTrades.length === 0
                ? <Badge label="No positions yet" variant="neutral" />
                : null
            }
          </div>

          {!loading && spotTrades.length === 0 && (
            <div className="px-5 py-12 text-center text-slate-600 text-sm">
              No trades yet.{' '}
              <button type="button" className="text-brand-400 hover:text-brand-300 underline underline-offset-2"
                onClick={() => navigate('/trades/new-spot')}>
                Log your first trade →
              </button>
            </div>
          )}

          {loading && (
            <div className="px-5 py-8 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-7 rounded bg-surface-700 animate-pulse" />
              ))}
            </div>
          )}

          {!loading && spotTrades.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-surface-700">
                    {['Pair', 'Opened', 'Entry', 'Qty', 'Cost', 'SL', 'P&L', 'Status', 'Actions'].map((h, i) => (
                      <th key={i} className="px-4 py-2.5 text-left text-slate-600 font-medium uppercase tracking-wider whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {spotTrades.map((t) => {
                    const pnlNum = t.realized_pnl ? parseFloat(t.realized_pnl) : null
                    const isOpen = t.status === 'open'
                    return (
                      <tr key={t.id} className="border-b border-surface-700/50 hover:bg-surface-700/30 transition-colors">
                        <td className="px-4 py-2.5 font-semibold text-slate-200">{t.pair}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">{fmtDate(t.created_at)}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-400">{fmt(t.entry_price)}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-400">{fmt(t.quantity, 4)}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-400">{fmt(t.total_cost)}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">{t.stop_loss ? fmt(t.stop_loss) : '—'}</td>
                        <td className="px-4 py-2.5 font-mono">
                          {pnlNum != null
                            ? <span className={pnlNum >= 0 ? 'text-emerald-400' : 'text-red-400'}>{pnlNum >= 0 ? '+' : ''}{fmt(pnlNum)}</span>
                            : <span className="text-slate-600">—</span>}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={cn(
                            'px-1.5 py-0.5 rounded text-[10px] font-medium border',
                            t.status === 'open'   ? 'text-sky-300 bg-sky-500/15 border-sky-500/30'
                            : t.status === 'closed' ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30'
                            : 'text-slate-500 bg-surface-700 border-surface-600',
                          )}>
                            {t.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5">
                          {isOpen ? (
                            <div className="flex items-center gap-2">
                              <button type="button" onClick={() => setClosingSpotTrade(t)}
                                className="text-[10px] text-emerald-400 hover:text-emerald-300 transition-colors flex items-center gap-1">
                                <CheckCircle2 size={11} /> Close
                              </button>
                              <button type="button" disabled={cancellingSpot === t.id}
                                onClick={() => handleSpotCancel(t.id)}
                                className="text-[10px] text-slate-500 hover:text-red-400 transition-colors flex items-center gap-1 disabled:opacity-40">
                                <XCircle size={11} /> Cancel
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-600">{t.closed_at ? fmtDate(t.closed_at) : '—'}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Trades table ────────────────────────────────────────────────────── */}
      {!isSpot && activeProfile && (
        <div className="rounded-xl bg-surface-800 border border-surface-700 overflow-hidden mb-6">
          {/* Table header bar */}
          <div className="flex items-center justify-between px-5 py-3 border-b border-surface-700">
            <span className="text-sm font-medium text-slate-400">
              Recent Trades
              {!loading && trades.length > 0 && (
                <span className="ml-2 text-xs text-slate-600">({trades.length})</span>
              )}
            </span>
            {loading
              ? <Loader2 size={14} className="animate-spin text-slate-600" />
              : trades.length === 0
                ? <Badge label="No trades yet" variant="neutral" />
                : null
            }
          </div>

          {/* Empty state */}
          {!loading && trades.length === 0 && (
            <div className="px-5 py-12 text-center text-slate-600 text-sm">
              No trades logged yet.{' '}
              <button
                type="button"
                className="text-brand-400 hover:text-brand-300 underline underline-offset-2 transition-colors"
                onClick={() => navigate('/trades/new')}
              >
                Log your first trade →
              </button>
            </div>
          )}

          {/* Loading skeleton */}
          {loading && (
            <div className="px-5 py-8 space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-7 rounded bg-surface-700 animate-pulse" />
              ))}
            </div>
          )}

          {/* ── Mobile card list ───────────────────────────────────────── */}
          {!loading && trades.length > 0 && (
            <div className="sm:hidden divide-y divide-surface-700/50">
              {trades.map((t) => {
                const pnlNum = t.realized_pnl
                  ? parseFloat(t.realized_pnl)
                  : t.booked_pnl
                    ? parseFloat(t.booked_pnl)
                    : null
                const isBull = pnlNum !== null && pnlNum > 0
                const isBear = pnlNum !== null && pnlNum < 0
                return (
                  <div
                    key={t.id}
                    onClick={() => navigate(`/trades/${t.id}`)}
                    className={cn(
                      'px-4 py-3 cursor-pointer transition-colors',
                      t.status === 'cancelled' ? 'opacity-40' : 'hover:bg-surface-700/30',
                    )}>
                    {/* pair + direction + status */}
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={cn(
                          'text-xs font-bold shrink-0',
                          t.direction === 'LONG' ? 'text-green-400' : 'text-red-400',
                        )}>
                          {t.direction}
                        </span>
                        <span className="text-sm font-semibold text-slate-200 truncate">
                          {t.instrument_display_name ?? t.pair}
                        </span>
                      </div>
                      <StatusBadge
                        status={t.status}
                        orderType={t.order_type}
                        isBe={t.is_be}
                        isAutomated={t.has_kraken_orders}
                      />
                    </div>
                    {/* date + entry + pnl */}
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-slate-500">
                        {(t.entry_date || t.created_at)
                          ? new Date(t.entry_date ?? t.created_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' })
                          : '—'}
                        {' · '}
                        <span className="text-slate-600">
                          @ {parseFloat(t.entry_price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}
                          {t.exit_price != null && (
                            <span className={cn('ml-1', isBull ? 'text-green-500/70' : isBear ? 'text-red-500/70' : 'text-slate-500')}>
                              → {parseFloat(t.exit_price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 5 })}
                            </span>
                          )}
                        </span>
                      </span>
                      {pnlNum !== null ? (
                        <div className="flex items-baseline gap-1.5">
                          <span className={cn('font-semibold', isBull ? 'text-green-400' : isBear ? 'text-red-400' : 'text-slate-400')}>
                            {isBull ? '+' : ''}{pnlNum.toFixed(2)}
                          </span>
                          {t.tp_hits && t.tp_hits.length > 0 && (
                            <span className="text-[9px] text-emerald-400/60">{t.tp_hits.map(n => `TP${n}`).join(' ')}✓</span>
                          )}
                        </div>
                      ) : (t.status === 'open' || t.status === 'partial') ? (
                        <span className="text-brand-500/60">Open</span>
                      ) : null}
                    </div>
                    {/* strategy chips + reviewed badge */}
                    {(t.strategy_ids && t.strategy_ids.length > 0 || t.is_reviewed || t.status !== 'cancelled') && (
                      <div className="flex flex-wrap items-center gap-1 mt-1.5">
                        {t.strategy_ids && t.strategy_ids.map((sid) => {
                          const s = strategyMap.get(sid)
                          return (
                            <span key={sid} className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-brand-600/15 border border-brand-500/30 text-[10px] font-medium text-brand-300">
                              {s?.emoji && <span>{s.emoji}</span>}
                              {s?.name ?? `#${sid}`}
                            </span>
                          )
                        })}
                        {t.status !== 'cancelled' && (
                          <span onClick={(e) => e.stopPropagation()}>
                            <QuickStrategyEdit
                              tradeId={t.id}
                              value={t.strategy_ids ?? []}
                              strategies={strategies}
                              onSaved={(ids, primary) => handleStrategiesSaved(t.id, ids, primary)}
                            />
                          </span>
                        )}
                        {t.is_reviewed && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-medium text-emerald-400"
                            title="Post-trade review complète : outcome + notes + screenshot + tags"
                          >
                            📋 reviewed
                          </span>
                        )}
                      </div>
                    )}
                    {/* pending actions */}
                    {t.status === 'pending' && (
                      <div className="flex gap-2 mt-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={activating === t.id}
                          onClick={() => handleActivate(t.id)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded text-[11px] font-medium text-green-400 bg-green-500/10 border border-green-500/30 disabled:opacity-40">
                          {activating === t.id ? <Loader2 size={10} className="animate-spin" /> : <span>▶</span>}
                          Activate
                        </button>
                        <button
                          type="button"
                          disabled={cancelling === t.id}
                          onClick={() => handleCancel(t.id)}
                          className="flex items-center gap-1 px-3 py-1.5 rounded text-[11px] font-medium text-slate-400 border border-surface-600 disabled:opacity-40">
                          {cancelling === t.id ? <Loader2 size={10} className="animate-spin" /> : <X size={10} />}
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {/* ── Desktop table ───────────────────────────────────────────── */}
          {!loading && trades.length > 0 && (
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-surface-700">
                    {([
                      ['Date',     ''],
                      ['Pair',     ''],
                      ['Side',     ''],
                      ['Status',   ''],
                      ['Entry',    ''],
                      ['Exit',     ''],
                      ['SL',       'hidden xl:table-cell'],
                      ['Risk $',   'hidden xl:table-cell'],
                      ['Strategy', ''],
                      ['P&L',      ''],
                      ['',         ''],
                    ] as [string, string][]).map(([h, cls], i) => (
                      <th
                        key={i}
                        className={cn('px-4 py-2.5 text-left text-slate-600 font-medium uppercase tracking-wider whitespace-nowrap', cls)}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {trades.map((t) => {
                    const pnlNum         = t.realized_pnl ? parseFloat(t.realized_pnl)
                                         : t.booked_pnl   ? parseFloat(t.booked_pnl)
                                         : null
                    const isBull         = pnlNum !== null && pnlNum > 0
                    const isBear         = pnlNum !== null && pnlNum < 0
                    const isActivatable  = t.status === 'pending'
                    const isCancellable  = t.status === 'pending'
                    const isActivating_  = activating === t.id
                    const isCancelling_  = cancelling === t.id
                    const isDimmed       = t.status === 'cancelled'

                    return (
                      <tr
                        key={t.id}
                        onClick={() => navigate(`/trades/${t.id}`)}
                        className={`border-b border-surface-700/50 transition-colors cursor-pointer ${
                          isDimmed
                            ? 'opacity-40 hover:opacity-60'
                            : 'hover:bg-surface-700/30'
                        }`}
                      >
                        {/* Date */}
                        <td className="px-4 py-2.5 text-slate-500 font-mono whitespace-nowrap">
                          {(t.entry_date || t.created_at)
                            ? new Date(t.entry_date ?? t.created_at).toLocaleDateString('en-GB', {
                                day: '2-digit', month: 'short', year: '2-digit',
                              })
                            : '—'}
                        </td>

                        {/* Pair + reviewed indicator */}
                        <td className="px-4 py-2.5 font-medium">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-slate-200 truncate">{t.instrument_display_name ?? t.pair}</span>
                            {t.instrument_display_name && (
                              <span className="shrink-0 text-[10px] text-slate-600 font-mono">{t.pair}</span>
                            )}
                            {t.is_reviewed && (
                              <span className="shrink-0 text-emerald-500 leading-none" title="Post-trade reviewed">📋</span>
                            )}
                          </div>
                        </td>

                        {/* Direction */}
                        <td className="px-4 py-2.5">
                          <span className={t.direction === 'LONG' ? 'text-green-400' : 'text-red-400'}>
                            {t.direction}
                          </span>
                        </td>

                        {/* Status */}
                        <td className="px-4 py-2.5">
                          <StatusBadge
                            status={t.status}
                            orderType={t.order_type}
                            isBe={t.is_be}
                            isAutomated={t.has_kraken_orders}
                          />
                        </td>

                        {/* Entry */}
                        <td className="px-4 py-2.5 text-slate-400 tabular-nums font-mono">
                          {parseFloat(t.entry_price).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 5,
                          })}
                        </td>

                        {/* Exit price */}
                        <td className="px-4 py-2.5 tabular-nums font-mono">
                          {t.exit_price != null ? (
                            <span className={t.realized_pnl != null && parseFloat(t.realized_pnl) < 0 ? 'text-red-400/80' : 'text-emerald-400/80'}>
                              {parseFloat(t.exit_price).toLocaleString('en-US', {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 5,
                              })}
                            </span>
                          ) : (
                            <span className="text-slate-700">—</span>
                          )}
                        </td>

                        {/* Stop loss — hidden on small/medium screens */}
                        <td className="hidden xl:table-cell px-4 py-2.5 text-red-500/70 tabular-nums font-mono">
                          {parseFloat(t.stop_loss).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 5,
                          })}
                        </td>

                        {/* Risk — hidden on small/medium screens */}
                        <td className="hidden xl:table-cell px-4 py-2.5 text-slate-500 tabular-nums">
                          ${parseFloat(t.risk_amount).toFixed(2)}
                        </td>

                        {/* Strategy badges */}
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {t.strategy_ids && t.strategy_ids.length > 0 ? (
                              t.strategy_ids.map((sid) => {
                                const s = strategyMap.get(sid)
                                return (
                                  <span key={sid}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded
                                      bg-brand-600/15 border border-brand-500/30 text-[10px] font-medium text-brand-300 whitespace-nowrap">
                                    {s?.emoji && <span>{s.emoji}</span>}
                                    {s?.name ?? `#${sid}`}
                                  </span>
                                )
                              })
                            ) : (
                              <span className="text-slate-700 text-[10px]">—</span>
                            )}
                            {t.status !== 'cancelled' && (
                              <QuickStrategyEdit
                                tradeId={t.id}
                                value={t.strategy_ids ?? []}
                                strategies={strategies}
                                onSaved={(ids, primary) => handleStrategiesSaved(t.id, ids, primary)}
                              />
                            )}
                          </div>
                        </td>

                        {/* P&L + TP hits */}
                        <td className="px-4 py-2.5 tabular-nums font-mono">
                          {pnlNum !== null ? (
                            <div className="flex flex-col gap-0.5">
                              <span className={isBull ? 'text-green-400' : isBear ? 'text-red-400' : 'text-slate-400'}>
                                {isBull ? '+' : ''}{pnlNum.toFixed(2)}
                                {!t.realized_pnl && t.booked_pnl && (
                                  <span className="ml-1 text-[9px] text-slate-500">partial</span>
                                )}
                              </span>
                              {t.tp_hits && t.tp_hits.length > 0 && (
                                <div className="flex gap-1">
                                  {t.tp_hits.map((n) => (
                                    <span key={n} className="text-[9px] text-emerald-400/70 font-medium">TP{n}✓</span>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : t.status === 'cancelled' ? (
                            <span className="text-slate-700">—</span>
                          ) : (
                            <span className="text-brand-500/60">Open</span>
                          )}
                        </td>



                        {/* Actions */}
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center gap-1.5">
                            {/* Activate — pending LIMIT only */}
                            {isActivatable && (
                              <button
                                type="button"
                                disabled={isActivating_}
                                onClick={() => handleActivate(t.id)}
                                className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium
                                           text-green-400 hover:text-green-300 hover:bg-green-500/10
                                           border border-transparent hover:border-green-500/30
                                           transition-colors disabled:opacity-40"
                                title="Mark this LIMIT order as triggered — reserves capital-risk"
                              >
                                {isActivating_
                                  ? <Loader2 size={10} className="animate-spin" />
                                  : <span>▶</span>
                                }
                                Activate
                              </button>
                            )}
                            {/* Cancel — pending LIMIT only */}
                            {isCancellable && (
                              <button
                                type="button"
                                disabled={isCancelling_}
                                onClick={() => handleCancel(t.id)}
                                className="flex items-center gap-1 px-2 py-1 rounded text-[10px] font-medium
                                           text-slate-500 hover:text-red-400 hover:bg-red-500/10
                                           border border-transparent hover:border-red-500/30
                                           transition-colors disabled:opacity-40"
                                title="Cancel this LIMIT order — no capital or win-rate impact"
                              >
                                {isCancelling_
                                  ? <Loader2 size={10} className="animate-spin" />
                                  : <X size={10} />
                                }
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Spot modals ───────────────────────────────────────────────────── */}
      {isSpot && closingSpotTrade && activeProfile && (
        <SpotCloseModal
          trade={closingSpotTrade}
          profileId={activeProfile.id}
          onClose={() => setClosingSpotTrade(null)}
          onSaved={() => { setClosingSpotTrade(null); fetchTrades() }}
        />
      )}
    </div>
  )
}
