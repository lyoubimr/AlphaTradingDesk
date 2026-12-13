// ── Discipline blocks ─────────────────────────────────────────────────────────
// Risk sizing vs plan, how trades ended vs the plan, and behaviour after losses.
import type { PlanAdherence, RiskProfile, TiltReport, TiltRow } from '../../../types/api'

const fmtR = (v: number | null | undefined) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}R`
const fmtMoney = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`
const pnlColor = (v: number) => (v >= 0 ? 'text-emerald-400' : 'text-red-400')

function Stat({ label, value, color = 'text-slate-200' }: { label: string; value: string; color?: string }) {
  return (
    <div className="bg-surface-800 border border-surface-700 rounded-lg px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-600">{label}</div>
      <div className={`text-lg font-bold tabular-nums ${color}`}>{value}</div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-slate-600 py-6 text-center">{text}</p>
}

// ── Risk per trade ────────────────────────────────────────────────────────────

export function RiskDiscipline({ data }: { data: RiskProfile }) {
  if (data.trades === 0) return <Empty text="No trade with a usable risk amount in this period." />
  const maxPct = Math.max(data.max_pct ?? 0, data.plan_pct ?? 0, 1)
  const overColor = data.over_plan_count > 0 ? 'text-amber-400' : 'text-emerald-400'

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Stat label="Avg risk / trade" value={`${data.avg_pct?.toFixed(1)}%`} />
        <Stat label="Max risk" value={`${data.max_pct?.toFixed(1)}%`} color="text-amber-400" />
        <Stat label="Plan" value={data.plan_pct != null ? `${data.plan_pct}%` : '—'} />
        <Stat label="Over plan" value={`${data.over_plan_count} / ${data.trades}`} color={overColor} />
      </div>

      {/* One bar per trade (oldest → newest); amber = above the plan */}
      <div className="relative h-24 flex items-end gap-[2px] border-b border-surface-700">
        {data.plan_pct != null && (
          <div
            className="absolute left-0 right-0 border-t border-dashed border-slate-500/60 pointer-events-none"
            style={{ bottom: `${(data.plan_pct / maxPct) * 100}%` }}
            title={`Plan ${data.plan_pct}%`}
          />
        )}
        {data.points.map(p => (
          <div
            key={p.trade_id}
            className={`flex-1 min-w-[3px] rounded-t-sm ${
              data.plan_pct != null && p.risk_pct > data.plan_pct ? 'bg-amber-500/70' : 'bg-violet-500/60'
            }`}
            style={{ height: `${Math.max((p.risk_pct / maxPct) * 100, 3)}%` }}
            title={`#${p.trade_id} · ${p.date} · risk ${p.risk_pct}% · P&L ${fmtMoney(p.pnl)}`}
          />
        ))}
      </div>

      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-600 text-left">
            <th className="py-1 font-medium">Risk / trade</th>
            <th className="py-1 font-medium text-right">Trades</th>
            <th className="py-1 font-medium text-right">WR</th>
            <th className="py-1 font-medium text-right">Avg R</th>
            <th className="py-1 font-medium text-right">P&L</th>
          </tr>
        </thead>
        <tbody>
          {data.buckets.map(b => (
            <tr key={b.label} className="border-t border-surface-800 text-slate-300">
              <td className="py-1.5">{b.label}</td>
              <td className="py-1.5 text-right tabular-nums">{b.trades}</td>
              <td className="py-1.5 text-right tabular-nums">{b.wr_pct != null ? `${b.wr_pct}%` : '—'}</td>
              <td className="py-1.5 text-right tabular-nums">{fmtR(b.avg_r)}</td>
              <td className={`py-1.5 text-right tabular-nums font-medium ${pnlColor(b.total_pnl)}`}>{fmtMoney(b.total_pnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[10px] text-slate-600">
        Risk = risk amount ÷ account capital when the trade was opened (deposits and earlier P&L included).
      </p>
    </div>
  )
}

// ── Plan adherence ────────────────────────────────────────────────────────────

export function PlanAdherenceCard({ data }: { data: PlanAdherence }) {
  const known = data.trades - data.unknown
  if (known <= 0) return <Empty text="Not enough SL / TP / exit data to compare with the plan." />
  const pct = (n: number) => (n / known) * 100
  const segments = [
    { key: 'tp', label: 'TP hit', n: data.tp_exits, cls: 'bg-emerald-500' },
    { key: 'mw', label: 'Closed manually in profit', n: data.manual_win_exits, cls: 'bg-sky-500' },
    { key: 'ml', label: 'Closed manually at a loss', n: data.manual_loss_exits, cls: 'bg-amber-500' },
    { key: 'sl', label: 'SL hit', n: data.sl_exits, cls: 'bg-red-500' },
  ]

  return (
    <div className="space-y-3">
      <div className="flex h-3 rounded-full overflow-hidden bg-surface-800">
        {segments.map(s => s.n > 0 && (
          <div key={s.key} className={s.cls} style={{ width: `${pct(s.n)}%` }} title={`${s.label}: ${s.n}`} />
        ))}
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {segments.map(s => (
          <li key={s.key} className="flex items-center justify-between text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className={`inline-block w-2 h-2 rounded-sm ${s.cls}`} />{s.label}
            </span>
            <span className="tabular-nums text-slate-200">{s.n} · {pct(s.n).toFixed(0)}%</span>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Stat label="Captured on manual wins"
          value={data.avg_capture_pct != null ? `${data.avg_capture_pct}%` : '—'} color="text-sky-400" />
        <Stat label="R left on the table" value={`${data.r_left_on_table.toFixed(1)}R`} color="text-sky-400" />
        <Stat label="Avg manual loss" value={fmtR(data.avg_manual_loss_r)} color="text-amber-400" />
      </div>
      <p className="text-[10px] text-slate-600">
        "Captured" = actual R ÷ planned R (TP) on trades you closed by hand in profit.
        {data.unknown > 0 && ` ${data.unknown} trade(s) ignored: SL, TP or exit missing.`}
        {' '}Results rely on the SL/TP recorded in ATD — trades entered late with approximate levels weaken this block.
      </p>
    </div>
  )
}

// ── Tilt / behaviour after losses ─────────────────────────────────────────────

function TiltTable({ title, rows }: { title: string; rows: TiltRow[] }) {
  if (rows.length === 0) return null
  return (
    <div>
      <h3 className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">{title}</h3>
      <table className="w-full text-xs">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-slate-600 text-left">
            <th className="py-1 font-medium"></th>
            <th className="py-1 font-medium text-right">Trades</th>
            <th className="py-1 font-medium text-right">WR</th>
            <th className="py-1 font-medium text-right">Avg R</th>
            <th className="py-1 font-medium text-right">P&L</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.label} className="border-t border-surface-800 text-slate-300">
              <td className="py-1.5">{r.label}</td>
              <td className="py-1.5 text-right tabular-nums">{r.trades}</td>
              <td className="py-1.5 text-right tabular-nums">{r.wr_pct != null ? `${r.wr_pct}%` : '—'}</td>
              <td className="py-1.5 text-right tabular-nums">{fmtR(r.avg_r)}</td>
              <td className={`py-1.5 text-right tabular-nums font-medium ${pnlColor(r.total_pnl)}`}>{fmtMoney(r.total_pnl)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function TiltCard({ data }: { data: TiltReport }) {
  if (data.after_losses.length === 0 && data.by_daily_order.length === 0) {
    return <Empty text="Not enough trades to analyse behaviour after losses." />
  }
  return (
    <div className="space-y-4">
      <TiltTable
        title="Before the trade"
        rows={[...data.after_losses, ...(data.reentry_30m ? [data.reentry_30m] : [])]}
      />
      <TiltTable title="Order of the day (UTC)" rows={data.by_daily_order} />
    </div>
  )
}
