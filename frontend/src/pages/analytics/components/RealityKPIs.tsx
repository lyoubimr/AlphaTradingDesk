// ── RealityKPIs ───────────────────────────────────────────────────────────────
// What really happened on the account: every closed trade except break-even.
// The disciplined view (strategy_broken trades removed) is shown as a secondary line.
import { InfoTip } from './SummaryKPIs'
import type { AnalyticsKPISummary, KPIReality } from '../../../types/api'

interface CardProps { label: string; value: string; sub?: string; color: string; tip: string; compact?: boolean }

function Card({ label, value, sub, color, tip, compact }: CardProps) {
  return (
    <div className="bg-surface-800 border border-surface-700 rounded-xl p-3.5 flex flex-col gap-1">
      <div className="flex items-center gap-0.5">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">{label}</span>
        <InfoTip text={tip} />
      </div>
      <span className={`${compact ? 'text-lg' : 'text-2xl'} font-bold tabular-nums leading-none ${color}`}>{value}</span>
      {sub && <span className="text-[11px] text-slate-500 leading-snug">{sub}</span>}
    </div>
  )
}

const fmtR = (v: number | null | undefined) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`
const fmtMoney = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`

export function RealityKPIs({ kpi, disciplined }: { kpi: KPIReality; disciplined: AnalyticsKPISummary }) {
  const wrColor = kpi.wr_pct == null ? 'text-slate-400'
    : kpi.wr_pct >= 55 ? 'text-emerald-400' : kpi.wr_pct >= 45 ? 'text-amber-400' : 'text-red-400'
  const pfColor = kpi.profit_factor == null ? 'text-slate-400'
    : kpi.profit_factor >= 1.5 ? 'text-emerald-400' : kpi.profit_factor >= 1 ? 'text-amber-400' : 'text-red-400'
  const exColor = kpi.expectancy_r == null ? 'text-slate-400'
    : kpi.expectancy_r > 0 ? 'text-emerald-400' : 'text-red-400'
  const pnlColor = kpi.total_pnl >= 0 ? 'text-emerald-400' : 'text-red-400'
  const streakColor = kpi.current_streak > 0 ? 'text-emerald-400' : kpi.current_streak < 0 ? 'text-red-400' : 'text-slate-400'
  const streakLabel = kpi.current_streak > 0 ? `${kpi.current_streak} Win`
    : kpi.current_streak < 0 ? `${Math.abs(kpi.current_streak)} Loss` : '–'

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
      <Card
        label="Win rate"
        value={kpi.wr_pct != null ? `${kpi.wr_pct}%` : '—'}
        sub={`${kpi.wins}W / ${kpi.losses}L${kpi.be_excluded > 0 ? ` · ${kpi.be_excluded} BE excl.` : ''} · Disciplined ${disciplined.disciplined_wr ?? '—'}%`}
        color={wrColor}
        tip="Win rate on every closed trade except break-even — what really happened. The disciplined figure removes trades where you broke your strategy rules."
      />
      <Card
        label="Profit factor"
        value={kpi.profit_factor != null ? kpi.profit_factor.toFixed(2) : '—'}
        sub={`Disciplined ${disciplined.profit_factor != null ? disciplined.profit_factor.toFixed(2) : '—'}`}
        color={pfColor}
        tip="Gross profit ÷ gross loss on all scored trades. Above 1 = profitable account."
      />
      <Card
        label="Expectancy"
        value={fmtR(kpi.expectancy_r)}
        sub={`Disciplined ${fmtR(disciplined.expectancy_r)}`}
        color={exColor}
        tip="Average R multiple per trade (realized P&L ÷ risk taken). In R, so trades sized differently stay comparable."
      />
      <Card
        label="Avg win / loss"
        value={`${fmtR(kpi.avg_win_r)} / ${fmtR(kpi.avg_loss_r)}`}
        sub={kpi.avg_win_pnl != null && kpi.avg_loss_pnl != null
          ? `${fmtMoney(kpi.avg_win_pnl)} / ${fmtMoney(kpi.avg_loss_pnl)}` : undefined}
        color="text-slate-200"
        compact
        tip="Average R multiple of winning trades and of losing trades (break-even excluded)."
      />
      <Card
        label="Total P&L"
        value={fmtMoney(kpi.total_pnl)}
        sub="all closed trades, BE included"
        color={pnlColor}
        tip="Sum of realized P&L of every closed trade in the period. Deposits and withdrawals are not included."
      />
      <Card
        label="Current streak"
        value={streakLabel}
        sub={`Best ${kpi.best_win_streak}W | Worst ${Math.abs(kpi.worst_loss_streak)}L`}
        color={streakColor}
        tip="Consecutive wins or losses, break-even trades ignored."
      />
    </div>
  )
}
