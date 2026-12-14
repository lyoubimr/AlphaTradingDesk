// ── WhatIfCard ────────────────────────────────────────────────────────────────
// "What if you had followed these rules?" — each rule replayed on the real history.
import { useMoney } from '../CurrencyContext'
import type { WhatIfScenario } from '../../../types/api'

export function WhatIfCard({ data }: { data: WhatIfScenario[] }) {
  const money = useMoney()
  if (data.length === 0) {
    return <p className="text-xs text-slate-600 py-6 text-center">Not enough trades to replay rules (5 needed).</p>
  }
  const combined = data.find(s => s.id === 'combined')
  const singles = data.filter(s => s.id !== 'combined').sort((a, b) => b.impact - a.impact)

  return (
    <div className="space-y-3">
      {combined && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/5 px-4 py-3">
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-wider text-violet-300/80">All together</div>
            <p className="text-sm text-slate-200 leading-snug">{combined.rule}</p>
          </div>
          <div className="text-right tabular-nums shrink-0">
            <div className="text-xs text-slate-500">
              {money(combined.pnl_before, { signed: false })} → <span className="text-slate-200">{money(combined.pnl_after, { signed: false })}</span>
            </div>
            <div className={`text-xl font-bold ${combined.impact >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {money(combined.impact)}
            </div>
          </div>
        </div>
      )}

      <ul className="divide-y divide-surface-800">
        {singles.map(s => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="text-sm text-slate-300 leading-snug">{s.rule}</p>
              <p className="text-[11px] text-slate-600">{s.trades_affected} trade{s.trades_affected > 1 ? 's' : ''} affected</p>
            </div>
            <span className={`shrink-0 text-sm font-bold tabular-nums ${s.impact >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {money(s.impact)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[10px] text-slate-600">
        Simple replay of your own history: same entries and outcomes, trades skipped or scaled down by the rule.
        It shows how much a habit costs, not what the future will bring. Daily loss limit and trade cap are read
        from your <span className="text-slate-400">Goals</span> settings — set them there and they appear here.
      </p>
    </div>
  )
}
