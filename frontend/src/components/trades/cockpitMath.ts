// Pure logic of the Risk Cockpit: how much can be risked on the next trade, and why.
import type { GoalProgressItem, RiskBudgetOut } from '../../types/api'

export type Tone = 'ok' | 'warn' | 'stop'
export type Limiter = 'cap' | 'budget' | 'daily' | null

export interface Amount {
  pct: number
  amount: number
}

export interface CockpitInput {
  capital: number
  riskDefaultPct: number
  /** Risk Guard ceiling per trade (% of capital), null when unknown */
  guardCapPct: number | null
  budget: RiskBudgetOut | null
  daily: GoalProgressItem | null
}

export interface CockpitState {
  recommended: Amount
  cap: Amount | null
  free: (Amount & { usedPct: number; maxPct: number; openTrades: number }) | null
  dailyLeft: (Amount & { pnlPct: number; limitPct: number; hit: boolean; goalHit: boolean }) | null
  maxNow: Amount
  limitedBy: Limiter
  tone: Tone
}

const EPS = 0.05

const toAmount = (pct: number, capital: number): Amount => ({ pct, amount: (pct / 100) * capital })

/** The global daily goal if any, else the first daily one. */
export function pickDailyGoal(items: GoalProgressItem[]): GoalProgressItem | null {
  const daily = items.filter((g) => g.period === 'daily')
  return daily.find((g) => g.style_id === null) ?? daily[0] ?? null
}

export function buildCockpit(input: CockpitInput): CockpitState {
  const { capital, riskDefaultPct, guardCapPct, budget, daily } = input
  const recommended = toAmount(riskDefaultPct, capital)
  const cap = guardCapPct != null ? toAmount(guardCapPct, capital) : null

  const free = budget
    ? {
        ...toAmount(Math.max(0, budget.budget_remaining_pct), capital),
        usedPct: budget.concurrent_risk_used_pct,
        maxPct: budget.max_concurrent_risk_pct,
        openTrades: budget.open_trades_count,
      }
    : null

  let dailyLeft: CockpitState['dailyLeft'] = null
  if (daily) {
    const pnlPct = parseFloat(daily.pnl_pct)
    const limitPct = parseFloat(daily.limit_pct)
    const leftPct = daily.limit_hit ? 0 : Math.max(0, pnlPct - limitPct)
    dailyLeft = { ...toAmount(leftPct, capital), pnlPct, limitPct, hit: daily.limit_hit, goalHit: daily.goal_hit }
  }

  const candidates: Array<{ by: Exclude<Limiter, null>; value: Amount }> = []
  if (cap) candidates.push({ by: 'cap', value: cap })
  if (free) candidates.push({ by: 'budget', value: free })
  if (dailyLeft) candidates.push({ by: 'daily', value: dailyLeft })

  const tightest = candidates.reduce<(typeof candidates)[number] | null>(
    (min, c) => (min === null || c.value.pct < min.value.pct ? c : min),
    null,
  )
  const maxNow = tightest ? tightest.value : recommended
  const fitsRecommended = maxNow.pct >= recommended.pct - EPS

  const tone: Tone = maxNow.pct <= EPS ? 'stop' : fitsRecommended ? 'ok' : 'warn'
  return {
    recommended,
    cap,
    free,
    dailyLeft,
    maxNow,
    limitedBy: fitsRecommended ? null : (tightest?.by ?? null),
    tone,
  }
}

export function rLabel(value: number): string {
  return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}R`
}
