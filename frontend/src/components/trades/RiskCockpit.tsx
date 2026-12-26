// ── RiskCockpit ─────────────────────────────────────────────────────────────
// Shown on the Trades page. The trade is opened on the broker first and logged here afterwards,
// so this answers one question beforehand: how much can I risk right now, and what is my edge?
// A slim sticky bar repeats the answer while the page is scrolled.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, Gauge, Layers, OctagonX, ShieldCheck, Target, Trophy, Wallet } from 'lucide-react'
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

const TONE: Record<Tone, { box: string; stripe: string; text: string; glow: string; bar: string; chip: string; icon: typeof CheckCircle2 }> = {
  ok:   { box: 'border-emerald-500/35 bg-gradient-to-br from-emerald-500/[0.10] via-emerald-500/[0.03] to-transparent', stripe: 'bg-emerald-500', text: 'text-emerald-400', glow: 'shadow-[0_0_32px_-14px_rgba(16,185,129,0.55)]', bar: 'border-emerald-500/50', chip: 'bg-emerald-500/15 ring-emerald-500/30', icon: CheckCircle2 },
  warn: { box: 'border-amber-500/35 bg-gradient-to-br from-amber-500/[0.10] via-amber-500/[0.03] to-transparent',       stripe: 'bg-amber-500',   text: 'text-amber-400',   glow: 'shadow-[0_0_32px_-14px_rgba(245,158,11,0.55)]', bar: 'border-amber-500/50',   chip: 'bg-amber-500/15 ring-amber-500/30',     icon: AlertTriangle },
  stop: { box: 'border-red-500/45 bg-gradient-to-br from-red-500/[0.12] via-red-500/[0.04] to-transparent',             stripe: 'bg-red-500',     text: 'text-red-400',     glow: 'shadow-[0_0_32px_-14px_rgba(239,68,68,0.65)]',  bar: 'border-red-500/60',     chip: 'bg-red-500/15 ring-red-500/30',         icon: OctagonX },
}

interface Verdict {
  label: string
  big: string
  pct: string | null
  detail: string
}

function buildVerdict(state: CockpitState, money: (v: number) => string): Verdict {
  const { maxNow, recommended, limitedBy } = state
  if (state.tone === 'stop') {
    const dailyHit = state.dailyLeft?.hit ?? false
    return dailyHit
      ? { label: 'Daily loss limit reached', big: 'STOP', pct: null, detail: 'Your Goal limit is hit. No new trade until tomorrow.' }
      : { label: 'No risk budget left', big: 'STOP', pct: null, detail: 'Wait for an open trade to close or move to break-even.' }
  }
  if (state.tone === 'warn') {
    const why = limitedBy === 'daily' ? 'your daily loss limit' : limitedBy === 'budget' ? 'your free risk budget' : 'the Risk Guard cap'
    return {
      label: 'Size down — risk at most',
      big: money(maxNow.amount),
      pct: `${maxNow.pct.toFixed(1)}% of capital`,
      detail: `Limited by ${why}. Your usual ${money(recommended.amount)} (${recommended.pct}%) does not fit.`,
    }
  }
  return {
    label: 'You can risk up to',
    big: money(maxNow.amount),
    pct: `${maxNow.pct.toFixed(1)}% of capital`,
    detail: `Recommended: ${money(recommended.amount)} (${recommended.pct}% of your capital).`,
  }
}

function Tile({ icon, label, value, sub, bar, tone = 'text-slate-100' }: {
  icon: ReactNode
  label: string
  value: string
  sub: string
  bar?: { used: number; tone: string }
  tone?: string
}) {
  return (
    <div className="rounded-xl bg-surface-800/80 border border-surface-700 px-3.5 py-3 flex flex-col gap-1 min-w-0">
      <div className="flex items-center gap-1.5 text-slate-500">
        {icon}
        <span className="text-[10px] font-medium uppercase tracking-wider">{label}</span>
      </div>
      <div className={cn('text-lg font-semibold tabular-nums leading-tight', tone)}>{value}</div>
      <div className="text-[11px] text-slate-500 leading-snug">{sub}</div>
      {bar && (
        <div className="h-1.5 rounded-full bg-surface-700 overflow-hidden mt-0.5">
          <div className={cn('h-full rounded-full transition-all', bar.tone)} style={{ width: `${Math.min(100, Math.max(0, bar.used))}%` }} />
        </div>
      )}
    </div>
  )
}

// Diverging bar around 0R: green to the right when profitable, red to the left when losing. 1R = full half.
function RBar({ value, faded }: { value: number; faded: boolean }) {
  return (
    <div className="relative h-2 w-24 shrink-0 rounded-full bg-surface-700 overflow-hidden">
      <div className="absolute inset-y-0 left-1/2 w-px bg-surface-400" />
      <div
        className={cn('absolute inset-y-0', value >= 0 ? 'left-1/2 bg-emerald-500' : 'right-1/2 bg-red-500', faded && 'opacity-40')}
        style={{ width: `${Math.min(50, Math.abs(value) * 50)}%` }}
      />
    </div>
  )
}

function BucketRow({ bucket, minTrades }: { bucket: StrengthBucket; minTrades: number }) {
  const tone = !bucket.reliable ? 'text-slate-400' : bucket.avg_r >= 0 ? 'text-emerald-400' : 'text-red-400'
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium text-slate-200 truncate">{bucket.label}</span>
        <span className={cn('text-sm font-semibold tabular-nums shrink-0', tone)}>{rLabel(bucket.avg_r)}</span>
      </div>
      <div className="flex items-center gap-2.5">
        <RBar value={bucket.avg_r} faded={!bucket.reliable} />
        <span className="text-[11px] text-slate-500 tabular-nums">
          {bucket.win_rate.toFixed(0)}% win · {bucket.trades} trades
          {!bucket.reliable && <span className="text-slate-600"> · &lt;{minTrades}, small sample</span>}
        </span>
      </div>
    </div>
  )
}

function EdgeBlock({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-800/80 border border-surface-700 px-3.5 py-3 space-y-2.5 min-w-0">
      <div className="flex items-center gap-1.5 text-slate-500">
        {icon}
        <span className="text-[10px] font-medium uppercase tracking-wider">{title}</span>
      </div>
      {children}
    </div>
  )
}

function Insight({ tone, children }: { tone: 'good' | 'warn' | 'info'; children: ReactNode }) {
  const style = {
    good: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25',
    warn: 'text-amber-300 bg-amber-500/10 border-amber-500/25',
    info: 'text-slate-300 bg-surface-700/60 border-surface-600',
  }[tone]
  return <p className={cn('text-[11px] rounded-lg border px-2.5 py-1.5 leading-snug', style)}>{children}</p>
}

function SessionNow({ strengths }: { strengths: StrengthsReport }) {
  const now = detectSession()
  const stats = strengths.sessions.find((s) => s.label === now)
  if (!stats || !stats.reliable) return <Insight tone="info">Now: {now} — not enough data yet.</Insight>
  if (strengths.best_session === now) return <Insight tone="good">✅ Now: {now} — your best session.</Insight>
  if (stats.avg_r < 0) return <Insight tone="warn">⚠️ Now: {now} — a weak session for you ({rLabel(stats.avg_r)}).</Insight>
  return <Insight tone="info">Now: {now} ({rLabel(stats.avg_r)}).</Insight>
}

function EdgeStrip({ strengths }: { strengths: StrengthsReport }) {
  const min = strengths.min_trades
  const best = strengths.sessions.find((s) => s.label === strengths.best_session)
  const firstBetter = strengths.first_trade.reliable && strengths.later_trades.reliable
    && strengths.first_trade.avg_r > strengths.later_trades.avg_r

  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 mb-2.5">
        <h3 className="text-sm font-semibold text-slate-200">Your edge</h3>
        <span className="text-[11px] text-slate-500">
          All {strengths.market_type} profiles ({strengths.profiles_count}) · {strengths.trades_count} scored trades · in R
        </span>
      </div>
      {strengths.trades_count < min ? (
        <p className="text-sm text-slate-500 rounded-xl bg-surface-800/90 border border-surface-700 p-4">
          Not enough closed trades yet ({strengths.trades_count}/{min}) to show what works for you.
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <EdgeBlock icon={<Clock size={13} />} title="Best session">
            {best ? <BucketRow bucket={best} minTrades={min} /> : <p className="text-xs text-slate-500">No session has {min}+ trades yet.</p>}
            <SessionNow strengths={strengths} />
          </EdgeBlock>
          <EdgeBlock icon={<Layers size={13} />} title="Trade order of the day">
            <BucketRow bucket={strengths.first_trade} minTrades={min} />
            <BucketRow bucket={strengths.later_trades} minTrades={min} />
            {firstBetter && <Insight tone="warn">Your 1st trade of the day is your best — be careful with the next ones.</Insight>}
          </EdgeBlock>
          <EdgeBlock icon={<Gauge size={13} />} title="Confidence score">
            {strengths.confidence ? (
              <>
                <BucketRow bucket={strengths.confidence.high} minTrades={min} />
                <BucketRow bucket={strengths.confidence.low} minTrades={min} />
                <Insight tone="good">Trade only with a score of {strengths.confidence.threshold}+.</Insight>
              </>
            ) : (
              <p className="text-xs text-slate-500">Not enough scored trades yet to find your threshold.</p>
            )}
          </EdgeBlock>
          <EdgeBlock icon={<Trophy size={13} />} title="Best strategies">
            {strengths.best_strategies.length > 0
              ? strengths.best_strategies.map((s) => <BucketRow key={s.label} bucket={s} minTrades={min} />)
              : <p className="text-xs text-slate-500">No profitable strategy with {min}+ trades yet.</p>}
          </EdgeBlock>
        </div>
      )}
    </div>
  )
}

// Slim bar that stays at the top while scrolling; zero height so it never shifts the page.
function StickyBar({ state, money, show }: { state: CockpitState; money: (v: number) => string; show: boolean }) {
  const t = TONE[state.tone]
  const Icon = t.icon
  const stop = state.tone === 'stop'
  return (
    <div className="sticky top-0 z-30 h-0">
      <div
        className={cn(
          'absolute inset-x-0 top-1 flex flex-wrap items-center gap-x-4 gap-y-0.5 rounded-xl border px-3.5 py-2',
          'bg-surface-900/95 backdrop-blur shadow-xl transition-all duration-200',
          t.bar,
          show ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-3 pointer-events-none',
        )}
        aria-hidden={!show}
      >
        <span className={cn('flex items-center gap-1.5 text-sm font-bold', t.text)}>
          <Icon size={16} />
          {stop ? 'STOP — do not open a trade' : `Max risk now ${money(state.maxNow.amount)} (${state.maxNow.pct.toFixed(1)}%)`}
        </span>
        {state.dailyLeft && !stop && (
          <span className="text-xs text-slate-400">Daily left <b className="text-slate-200 tabular-nums">{money(state.dailyLeft.amount)}</b></span>
        )}
        {state.free && !stop && (
          <span className="text-xs text-slate-400">Free budget <b className="text-slate-200 tabular-nums">{money(state.free.amount)}</b></span>
        )}
      </div>
    </div>
  )
}

export function RiskCockpit({ profile, refreshKey }: Props) {
  const [budget, setBudget] = useState<RiskBudgetOut | null>(null)
  const [guardCapPct, setGuardCapPct] = useState<number | null>(null)
  const [daily, setDaily] = useState<GoalProgressItem | null>(null)
  const [strengths, setStrengths] = useState<StrengthsReport | null>(null)
  const [heroVisible, setHeroVisible] = useState(true)
  const heroRef = useRef<HTMLDivElement>(null)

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
  const hasCapital = Number.isFinite(capital) && capital > 0

  // The sticky bar only appears once the big verdict has scrolled out of view
  useEffect(() => {
    const el = heroRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => setHeroVisible(entry.isIntersecting))
    observer.observe(el)
    return () => observer.disconnect()
  }, [hasCapital])

  if (!hasCapital) return null

  const state = buildCockpit({
    capital,
    riskDefaultPct: parseFloat(profile.risk_percentage_default),
    guardCapPct,
    budget,
    daily,
  })
  const money = (v: number) => formatMoney(v, profile.currency, { signed: false, decimals: 2 })
  const t = TONE[state.tone]
  const Icon = t.icon
  const verdict = buildVerdict(state, money)
  const free = state.free
  const dailyLeft = state.dailyLeft
  const stop = state.tone === 'stop'

  return (
    <>
      <StickyBar state={state} money={money} show={!heroVisible} />
      <section className="mb-8 space-y-5">
        <div ref={heroRef} className={cn('relative overflow-hidden rounded-2xl border p-4 sm:p-5 space-y-4', t.box, t.glow)}>
          <div className={cn('absolute inset-y-0 left-0 w-1', t.stripe)} />
          <div className="flex items-center gap-3.5 pl-2">
            <div className={cn('shrink-0 grid place-items-center w-11 h-11 rounded-xl ring-1', t.chip)}>
              <Icon size={22} className={t.text} />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-widest text-slate-500">Risk cockpit · before you open on your broker</div>
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 mt-1">
                <span className="text-xs font-medium text-slate-300">{verdict.label}</span>
                <span className={cn('text-3xl sm:text-4xl font-bold tabular-nums leading-none tracking-tight', t.text)}>{verdict.big}</span>
                {verdict.pct && <span className="text-sm font-medium text-slate-400 tabular-nums">{verdict.pct}</span>}
              </div>
              <div className="text-xs text-slate-400 mt-1.5">{verdict.detail}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <Tile
              icon={<Target size={13} />}
              label="Recommended risk"
              value={money(state.recommended.amount)}
              sub={`${state.recommended.pct}% of ${money(capital)}`}
            />
            <Tile
              icon={<ShieldCheck size={13} />}
              label="Hard cap per trade"
              value={state.cap ? money(state.cap.amount) : '—'}
              sub={state.cap ? `${state.cap.pct}% · Risk Guard` : 'No Risk Guard cap set'}
            />
            <Tile
              icon={<Wallet size={13} />}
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
              icon={<CalendarClock size={13} />}
              label="Daily loss left"
              value={dailyLeft ? money(dailyLeft.amount) : '—'}
              sub={dailyLeft
                ? `Today ${dailyLeft.pnlPct >= 0 ? '+' : ''}${dailyLeft.pnlPct.toFixed(1)}% · limit ${dailyLeft.limitPct}%${dailyLeft.goalHit ? ' · 🎯 goal hit' : ''}`
                : 'No daily goal — set one in Goals'}
              tone={dailyLeft?.hit ? 'text-red-400' : stop ? 'text-red-400' : undefined}
              bar={dailyLeft && dailyLeft.limitPct < 0 ? {
                used: Math.max(0, (1 - (dailyLeft.pnlPct - dailyLeft.limitPct) / Math.abs(dailyLeft.limitPct)) * 100),
                tone: dailyLeft.hit ? 'bg-red-500' : dailyLeft.pnlPct < dailyLeft.limitPct / 2 ? 'bg-amber-500' : 'bg-emerald-500',
              } : undefined}
            />
          </div>
        </div>

        {strengths && <EdgeStrip strengths={strengths} />}
      </section>
    </>
  )
}
