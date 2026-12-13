// ── KeyFindings ───────────────────────────────────────────────────────────────
// Deterministic, rule-based read of the report (no AI): the few facts that move the P&L.
// A segment is only quoted with at least MIN_N trades.
import type { PerformanceReport } from '../../../types/api'

const MIN_N = 5

type Tone = 'good' | 'bad' | 'neutral'
interface Finding { tone: Tone; icon: string; title: string; detail: string }

const money = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(0)}`
const fmtR = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`)

function weeklyPnl(report: PerformanceReport): { week: string; pnl: number }[] {
  const byWeek = new Map<string, number>()
  for (const p of report.equity_curve) {
    const d = new Date(`${p.date}T00:00:00Z`)
    // ISO week key: Thursday-based year + week number
    const day = (d.getUTCDay() + 6) % 7
    d.setUTCDate(d.getUTCDate() - day + 3)
    const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
    const week = 1 + Math.round(((d.getTime() - firstThursday.getTime()) / 86400000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7)
    const key = `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
    byWeek.set(key, (byWeek.get(key) ?? 0) + p.pnl)
  }
  return [...byWeek.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, pnl]) => ({ week, pnl }))
}

function buildFindings(report: PerformanceReport): Finding[] {
  const out: Finding[] = []
  const k = report.kpi_all
  if (k.trades === 0) return out

  // 1. Account verdict
  const verdictTone: Tone = k.total_pnl >= 0 ? 'good' : 'bad'
  const maxDd = report.drawdown.length > 0 ? Math.min(...report.drawdown.map(d => d.drawdown_pct)) : 0
  out.push({
    tone: verdictTone,
    icon: k.total_pnl >= 0 ? '📈' : '📉',
    title: `${money(k.total_pnl)} on ${k.trades} scored trades`,
    detail: `Win rate ${k.wr_pct ?? '—'}%, profit factor ${k.profit_factor?.toFixed(2) ?? '—'}, expectancy ${fmtR(k.expectancy_r)} per trade, max drawdown ${maxDd.toFixed(0)}%.`,
  })

  // 2. Trend: last two weeks
  const weeks = weeklyPnl(report)
  if (weeks.length >= 2) {
    const last = weeks[weeks.length - 1]
    const prev = weeks[weeks.length - 2]
    out.push({
      tone: last.pnl >= prev.pnl ? 'good' : 'bad',
      icon: '🗓️',
      title: `${last.week}: ${money(last.pnl)} vs ${money(prev.pnl)} the week before`,
      detail: 'Weekly P&L by close date. Compare with the risk and pair mix below to see what changed.',
    })
  }

  // 3. Best / worst pair by total P&L
  const pairs = report.pair_leaderboard.filter(p => p.trades >= MIN_N)
  if (pairs.length > 0) {
    const best = pairs.reduce((a, b) => (b.total_pnl > a.total_pnl ? b : a))
    const worst = pairs.reduce((a, b) => (b.total_pnl < a.total_pnl ? b : a))
    if (best.total_pnl > 0) {
      out.push({
        tone: 'good', icon: '🏆',
        title: `${best.label}: ${money(best.total_pnl)}`,
        detail: `Best pair — ${best.trades} trades, win rate ${best.wr_pct ?? '—'}%.`,
      })
    }
    if (worst.total_pnl < 0 && worst.label !== best.label) {
      out.push({
        tone: 'bad', icon: '🕳️',
        title: `${worst.label}: ${money(worst.total_pnl)}`,
        detail: `Biggest leak — ${worst.trades} trades, win rate ${worst.wr_pct ?? '—'}%.`,
      })
    }
  }

  // 4. Risk sizing
  const risk = report.risk_profile
  if (risk.trades >= MIN_N && risk.plan_pct != null && risk.avg_pct != null) {
    const share = risk.over_plan_count / risk.trades
    if (share >= 0.3) {
      out.push({
        tone: 'bad', icon: '🎚️',
        title: `Risk above plan on ${risk.over_plan_count} of ${risk.trades} trades`,
        detail: `Average ${risk.avg_pct}% of the account per trade vs a ${risk.plan_pct}% plan (max ${risk.max_pct}%).`,
      })
    }
    const heavy = risk.buckets.find(b => b.label === '>30%' && b.trades >= MIN_N)
    if (heavy && heavy.total_pnl < 0) {
      out.push({
        tone: 'bad', icon: '💥',
        title: `Trades risking more than 30%: ${money(heavy.total_pnl)}`,
        detail: `${heavy.trades} trades, win rate ${heavy.wr_pct ?? '—'}%.`,
      })
    }
  }

  // 5. Exits vs plan
  const plan = report.plan_adherence
  if (plan.manual_win_exits >= MIN_N && plan.avg_capture_pct != null) {
    out.push({
      tone: 'bad', icon: '✂️',
      title: `Winners cut early keep ${plan.avg_capture_pct}% of the planned R`,
      detail: `${plan.manual_win_exits} manual exits in profit left about ${plan.r_left_on_table.toFixed(1)}R on the table.`,
    })
  }

  // 6. Behaviour after losses / order of the day
  const afterLosses = report.tilt.after_losses.find(r => r.label.includes('2+') && r.trades >= MIN_N)
  if (afterLosses && afterLosses.total_pnl < 0) {
    out.push({
      tone: 'bad', icon: '🔁',
      title: `After 2+ losses in a row: ${money(afterLosses.total_pnl)}`,
      detail: `${afterLosses.trades} trades, win rate ${afterLosses.wr_pct ?? '—'}%.`,
    })
  }
  const first = report.tilt.by_daily_order.find(r => r.label.startsWith('1st') && r.trades >= MIN_N)
  const later = report.tilt.by_daily_order.filter(r => !r.label.startsWith('1st'))
  const laterN = later.reduce((s, r) => s + r.trades, 0)
  const laterPnl = later.reduce((s, r) => s + r.total_pnl, 0)
  if (first && laterN >= MIN_N && first.total_pnl > 0 && laterPnl < 0) {
    out.push({
      tone: 'bad', icon: '1️⃣',
      title: `1st trade of the day ${money(first.total_pnl)}, the following ones ${money(laterPnl)}`,
      detail: `${first.trades} first trades vs ${laterN} later trades.`,
    })
  }

  // 7. Sessions
  const sessions = report.wr_by_session.filter(s => s.label !== 'Unknown' && s.trades >= MIN_N)
  if (sessions.length >= 2) {
    const worst = sessions.reduce((a, b) => (b.total_pnl < a.total_pnl ? b : a))
    if (worst.total_pnl < 0) {
      out.push({
        tone: 'bad', icon: '🕐',
        title: `${worst.label} session: ${money(worst.total_pnl)}`,
        detail: `${worst.trades} trades, win rate ${worst.wr_pct ?? '—'}%.`,
      })
    }
  }
  return out.slice(0, 8)
}

const TONE: Record<Tone, string> = {
  good: 'border-emerald-500/30 bg-emerald-500/5',
  bad: 'border-red-500/25 bg-red-500/5',
  neutral: 'border-surface-700 bg-surface-800',
}

export function KeyFindings({ report }: { report: PerformanceReport }) {
  const findings = buildFindings(report)
  if (findings.length === 0) return <p className="text-xs text-slate-600 py-4 text-center">Not enough closed trades yet.</p>
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
      {findings.map((f, i) => (
        <div key={i} className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${TONE[f.tone]}`}>
          <span className="text-lg leading-none mt-0.5">{f.icon}</span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-100 leading-snug">{f.title}</p>
            <p className="text-xs text-slate-400 leading-relaxed mt-0.5">{f.detail}</p>
          </div>
        </div>
      ))}
    </div>
  )
}

// ── DataQualityBanner ─────────────────────────────────────────────────────────
// Missing journal data weakens some blocks — say it once, at the top.
export function DataQualityBanner({ report }: { report: PerformanceReport }) {
  const unassigned = report.wr_by_strategy.find(s => s.label === 'Unassigned')?.trades ?? 0
  const notReviewed = report.review_rate.total_closed - report.review_rate.reviewed_count
  const unknownExits = report.plan_adherence.unknown
  const notes: string[] = []
  if (unassigned > 0) notes.push(`${unassigned} trade${unassigned > 1 ? 's' : ''} without a strategy`)
  if (notReviewed > 0) notes.push(`${notReviewed} trade${notReviewed > 1 ? 's' : ''} not fully reviewed`)
  if (unknownExits > 0) notes.push(`${unknownExits} trade${unknownExits > 1 ? 's' : ''} without usable SL/TP`)
  if (notes.length === 0) return null
  return (
    <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-200/80">
      <span>🧩</span>
      <p>
        <span className="font-semibold text-amber-300">Data to complete: </span>
        {notes.join(' · ')}. Strategy and plan-adherence statistics get more reliable as these are filled in.
      </p>
    </div>
  )
}
