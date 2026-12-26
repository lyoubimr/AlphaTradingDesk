// ── RiskCockpit ─────────────────────────────────────────────────────────────
// Shown on the Trades page. The trade is opened on the broker first and logged here afterwards,
// so this answers one question beforehand: how much can I risk right now, and what is my edge?
import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, OctagonX } from 'lucide-react'
import { analyticsApi, goalsApi, riskApi } from '../../lib/api'
import { cn } from '../../lib/cn'
import { formatMoney } from '../../pages/analytics/money'
import { detectSession } from '../../utils/sessionUtils'
import type { GoalProgressItem, Profile, RiskBudgetOut, StrengthBucket, StrengthsReport } from '../../types/api'
import { buildCockpit, pickDailyGoal, rLabel, type CockpitState, type Tone } from './cockpitMath'

interface Props {
  profile: Profile
  /** Any value that changes when the trades list was refreshed */
  refreshKey?: unknown
}

const TONE_STYLE: Record<Tone, { box: string; text: string; icon: typeof CheckCircle2 }> = {
  ok:   { box: 'border-emerald-500/30 bg-emerald-500/5', text: 'text-emerald-400', icon: CheckCircle2 },
  warn: { box: 'border-amber-500/30 bg-amber-500/5',     text: 'text-amber-400',   icon: AlertTriangle },
  stop: { box: 'border-red-500/30 bg-red-500/5',         text: 'text-red-400',     icon: OctagonX },
}

function Tile({ label, value, sub, bar, tone = 'text-slate-100' }: {
  label: string
  value: string
  sub: string
  bar?: { used: number; tone: string }
  tone?: string
}) {
  return (
    <div className="rounded-xl bg-surface-800 border border-surface-700 p-3.5 flex flex-col gap-1 min-w-0">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{label}</div>
      <div className={cn('text-xl font-semibold tabular-nums leading-tight', tone)}>{value}</div>
      <div className="text-xs text-slate-500 leading-snug">{sub}</div>
      {bar && (
        <div className="h-1.5 rounded-full bg-surface-700 overflow-hidden mt-1">
          <div className={cn('h-full rounded-full', bar.tone)} style={{ width: `${Math.min(100, Math.max(0, bar.used))}%` }} />
        </div>
      )}
    </div>
  )
}

function verdictText(state: CockpitState, money: (v: number) => string, dailyHit: boolean): { title: string; detail: string } {
  const { maxNow, recommended, limitedBy } = state
  if (state.tone === 'stop') {
    return dailyHit
      ? { title: 'Daily loss limit reached — stop trading today', detail: 'Your Goal limit is hit. No new trade until tomorrow.' }
      : { title: 'No risk budget left — do not open a trade', detail: 'Wait for an open trade to close or move to break-even.' }
  }
  const upTo = `${money(maxNow.amount)} (${maxNow.pct.toFixed(1)}%)`
  if (state.tone === 'warn') {
    const why = limitedBy === 'daily' ? 'your daily loss limit' : limitedBy === 'budget' ? 'your free risk budget' : 'the Risk Guard cap'
    return {
      title: `Size down: risk at most ${upTo}`,
      detail: `Limited by ${why}. Your usual ${money(recommended.amount)} (${recommended.pct}%) does not fit.`,
    }
  }
  return {
    title: `You can risk up to ${upTo}`,
    detail: `Recommended: ${money(recommended.amount)} (${recommended.pct}% of your capital).`,
  }
}

function BucketLine({ bucket, minTrades }: { bucket: StrengthBucket; minTrades: number }) {
  const tone = !bucket.reliable ? 'text-slate-400' : bucket.avg_r >= 0 ? 'text-emerald-400' : 'text-red-400'
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-slate-300 truncate">{bucket.label}</span>
      <span className="shrink-0 tabular-nums text-xs">
        <span className={cn('font-semibold', tone)}>{rLabel(bucket.avg_r)}</span>
        <span className="text-slate-500"> · {bucket.win_rate.toFixed(0)}% win · {bucket.trades} trades</span>
        {!bucket.reliable && <span className="text-slate-600"> (&lt;{minTrades}, small sample)</span>}
      </span>
    </div>
  )
}

function EdgeBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-800 border border-surface-700 p-3.5 space-y-1.5 min-w-0">
      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500">{title}</div>
      {children}
    </div>
  )
}

function SessionNow({ strengths }: { strengths: StrengthsReport }) {
  const now = detectSession()
  const stats = strengths.sessions.find((s) => s.label === now)
  if (!stats || !stats.reliable) {
    return <p className="text-xs text-slate-500">Now: {now} — not enough data yet.</p>
  }
  if (strengths.best_session === now) {
    return <p className="text-xs text-emerald-400">✅ Now: {now} — your best session.</p>
  }
  if (stats.avg_r < 0) {
    return <p className="text-xs text-amber-400">⚠️ Now: {now} — a weak session for you ({rLabel(stats.avg_r)}).</p>
  }
  return <p className="text-xs text-slate-400">Now: {now} ({rLabel(stats.avg_r)}).</p>
}

function EdgeStrip({ strengths }: { strengths: StrengthsReport }) {
  const min = strengths.min_trades
  const best = strengths.sessions.find((s) => s.label === strengths.best_session)
  const firstBetter = strengths.first_trade.reliable && strengths.later_trades.reliable
    && strengths.first_trade.avg_r > strengths.later_trades.avg_r

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 mb-2">
        <h3 className="text-sm font-semibold text-slate-200">Your edge</h3>
        <span className="text-xs text-slate-500">
          All {strengths.market_type} profiles ({strengths.profiles_count}) · {strengths.trades_count} scored trades · in R
        </span>
      </div>
      {strengths.trades_count < min ? (
        <p className="text-sm text-slate-500 rounded-xl bg-surface-800 border border-surface-700 p-3.5">
          Not enough closed trades yet ({strengths.trades_count}/{min}) to show what works for you.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <EdgeBlock title="Best session">
            {best ? <BucketLine bucket={best} minTrades={min} /> : <p className="text-xs text-slate-500">No session has {min}+ trades yet.</p>}
            <SessionNow strengths={strengths} />
          </EdgeBlock>
          <EdgeBlock title="Trade order of the day">
            <BucketLine bucket={strengths.first_trade} minTrades={min} />
            <BucketLine bucket={strengths.later_trades} minTrades={min} />
            {firstBetter && <p className="text-xs text-amber-400">Your 1st trade of the day is your best — be careful with the next ones.</p>}
          </EdgeBlock>
          <EdgeBlock title="Confidence score">
            {strengths.confidence ? (
              <>
                <BucketLine bucket={strengths.confidence.high} minTrades={min} />
                <BucketLine bucket={strengths.confidence.low} minTrades={min} />
                <p className="text-xs text-slate-500">Trade only with a score of {strengths.confidence.threshold}+.</p>
              </>
            ) : (
              <p className="text-xs text-slate-500">Not enough scored trades yet to find your threshold.</p>
            )}
          </EdgeBlock>
          <EdgeBlock title="Best strategies">
            {strengths.best_strategies.length > 0
              ? strengths.best_strategies.map((s) => <BucketLine key={s.label} bucket={s} minTrades={min} />)
              : <p className="text-xs text-slate-500">No profitable strategy with {min}+ trades yet.</p>}
          </EdgeBlock>
        </div>
      )}
    </div>
  )
}

export function RiskCockpit({ profile, refreshKey }: Props) {
  const [budget, setBudget] = useState<RiskBudgetOut | null>(null)
  const [guardCapPct, setGuardCapPct] = useState<number | null>(null)
  const [daily, setDaily] = useState<GoalProgressItem | null>(null)
  const [strengths, setStrengths] = useState<StrengthsReport | null>(null)

  useEffect(() => {
    let cancelled = false
    const id = profile.id
    riskApi.getBudget(id).then((b) => { if (!cancelled) setBudget(b) }).catch(() => { if (!cancelled) setBudget(null) })
    riskApi.getSettings(id).then((s) => {
      const guard = (s.config.risk_guard ?? {}) as { max_risk_pct_override?: number }
      if (!cancelled) setGuardCapPct(typeof guard.max_risk_pct_override === 'number' ? guard.max_risk_pct_override : null)
    }).catch(() => { if (!cancelled) setGuardCapPct(null) })
    goalsApi.progress(id).then((g) => { if (!cancelled) setDaily(pickDailyGoal(g)) }).catch(() => { if (!cancelled) setDaily(null) })
    analyticsApi.getStrengths(id).then((s) => { if (!cancelled) setStrengths(s) }).catch(() => { if (!cancelled) setStrengths(null) })
    return () => { cancelled = true }
  }, [profile.id, refreshKey])

  const capital = parseFloat(profile.capital_current)
  if (!Number.isFinite(capital) || capital <= 0) return null

  const state = buildCockpit({
    capital,
    riskDefaultPct: parseFloat(profile.risk_percentage_default),
    guardCapPct,
    budget,
    daily,
  })
  const money = (v: number) => formatMoney(v, profile.currency, { signed: false, decimals: 2 })
  const { box, text, icon: Icon } = TONE_STYLE[state.tone]
  const verdict = verdictText(state, money, state.dailyLeft?.hit ?? false)
  const free = state.free
  const dailyLeft = state.dailyLeft

  return (
    <section className="mb-8 space-y-4">
      <div className={cn('rounded-2xl border p-4 space-y-3', box)}>
        <div className="flex items-start gap-3">
          <Icon size={22} className={cn('shrink-0 mt-0.5', text)} />
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-widest text-slate-500">Risk cockpit — before you open on your broker</div>
            <div className={cn('text-lg sm:text-xl font-bold leading-snug', text)}>{verdict.title}</div>
            <div className="text-xs text-slate-400 mt-0.5">{verdict.detail}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Tile
            label="Recommended risk"
            value={money(state.recommended.amount)}
            sub={`${state.recommended.pct}% of ${money(capital)}`}
          />
          <Tile
            label="Hard cap per trade"
            value={state.cap ? money(state.cap.amount) : '—'}
            sub={state.cap ? `${state.cap.pct}% · Risk Guard` : 'No Risk Guard cap set'}
          />
          <Tile
            label="Free risk budget"
            value={free ? money(free.amount) : '—'}
            sub={free
              ? `${free.pct.toFixed(1)}% free of ${free.maxPct}% · ${free.openTrades} open trade${free.openTrades === 1 ? '' : 's'}`
              : 'Budget unavailable'}
            tone={free && free.pct <= 0.05 ? 'text-red-400' : undefined}
            bar={free ? {
              used: free.maxPct > 0 ? (free.usedPct / free.maxPct) * 100 : 0,
              tone: free.pct <= 0.05 ? 'bg-red-500' : free.usedPct / free.maxPct > 0.7 ? 'bg-amber-500' : 'bg-emerald-500',
            } : undefined}
          />
          <Tile
            label="Daily loss left"
            value={dailyLeft ? money(dailyLeft.amount) : '—'}
            sub={dailyLeft
              ? `Today ${dailyLeft.pnlPct >= 0 ? '+' : ''}${dailyLeft.pnlPct.toFixed(1)}% · limit ${dailyLeft.limitPct}%${dailyLeft.goalHit ? ' · 🎯 goal hit' : ''}`
              : 'No daily goal — set one in Goals'}
            tone={dailyLeft?.hit ? 'text-red-400' : undefined}
            bar={dailyLeft && dailyLeft.limitPct < 0 ? {
              used: Math.max(0, (1 - (dailyLeft.pnlPct - dailyLeft.limitPct) / Math.abs(dailyLeft.limitPct)) * 100),
              tone: dailyLeft.hit ? 'bg-red-500' : dailyLeft.pnlPct < dailyLeft.limitPct / 2 ? 'bg-amber-500' : 'bg-emerald-500',
            } : undefined}
          />
        </div>
      </div>

      {strengths && <EdgeStrip strengths={strengths} />}
    </section>
  )
}
