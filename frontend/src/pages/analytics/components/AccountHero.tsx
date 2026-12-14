// ── AccountHero ───────────────────────────────────────────────────────────────
// First thing on the page: how much the account made or lost, in the profile currency.
import { useMoney } from '../CurrencyContext'
import type { PerformanceReport } from '../../../types/api'

interface Props {
  report: PerformanceReport
  /** capital_start + net deposits — base for the % return */
  investedCapital: number | null
}

function Chip({ label, value, tone = 'text-slate-200' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-[88px]">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className={`text-lg font-bold tabular-nums leading-tight ${tone}`}>{value}</div>
    </div>
  )
}

export function AccountHero({ report, investedCapital }: Props) {
  const money = useMoney()
  const k = report.kpi_all
  if (k.trades === 0) return null

  const positive = k.total_pnl >= 0
  const maxDd = report.drawdown.length > 0 ? Math.min(...report.drawdown.map(d => d.drawdown_pct)) : 0
  const returnPct = investedCapital && investedCapital > 0 ? (k.total_pnl / investedCapital) * 100 : null
  const wrTone = k.wr_pct == null ? 'text-slate-300' : k.wr_pct >= 50 ? 'text-emerald-400' : 'text-amber-400'
  const pfTone = k.profit_factor == null ? 'text-slate-300' : k.profit_factor >= 1 ? 'text-emerald-400' : 'text-red-400'
  const exTone = k.expectancy_r == null ? 'text-slate-300' : k.expectancy_r > 0 ? 'text-emerald-400' : 'text-red-400'

  return (
    <div
      className={`rounded-2xl border px-5 py-4 flex flex-wrap items-center justify-between gap-x-8 gap-y-4 ${
        positive ? 'border-emerald-500/25 bg-emerald-500/5' : 'border-red-500/25 bg-red-500/5'
      }`}
    >
      <div>
        <div className="text-[10px] uppercase tracking-widest text-slate-500">Net result</div>
        <div className={`text-4xl font-bold tabular-nums leading-none mt-1 ${positive ? 'text-emerald-400' : 'text-red-400'}`}>
          {money(k.total_pnl, { decimals: 2 })}
        </div>
        <div className="text-xs text-slate-500 mt-1.5">
          {k.trades} scored trades{k.be_excluded > 0 ? ` · ${k.be_excluded} break-even` : ''}
          {returnPct != null && ` · ${returnPct >= 0 ? '+' : ''}${returnPct.toFixed(1)}% of invested capital`}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-7 gap-y-3">
        <Chip label="Win rate" value={k.wr_pct != null ? `${k.wr_pct}%` : '—'} tone={wrTone} />
        <Chip label="Profit factor" value={k.profit_factor != null ? k.profit_factor.toFixed(2) : '—'} tone={pfTone} />
        <Chip
          label="Expectancy"
          value={k.expectancy_r != null ? `${k.expectancy_r >= 0 ? '+' : ''}${k.expectancy_r.toFixed(2)}R` : '—'}
          tone={exTone}
        />
        <Chip label="Max drawdown" value={`${maxDd.toFixed(0)}%`} tone="text-red-400" />
      </div>
    </div>
  )
}
