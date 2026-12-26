import { describe, it, expect } from 'vitest'
import { buildCockpit, pickDailyGoal } from '../components/trades/cockpitMath'
import type { GoalProgressItem, RiskBudgetOut } from '../types/api'

const budget = (remainingPct: number, usedPct = 0): RiskBudgetOut => ({
  profile_id: 8, capital_current: 55, risk_pct_default: 12, max_concurrent_risk_pct: 15,
  concurrent_risk_used_pct: usedPct, budget_remaining_pct: remainingPct,
  budget_remaining_amount: (remainingPct / 100) * 55, open_trades_count: usedPct > 0 ? 1 : 0,
  pending_trades_count: 0,
  alert_risk_saturated: false, alert_threshold_pct: 100, force_allowed: false,
})

const goal = (over: Partial<GoalProgressItem> = {}): GoalProgressItem => ({
  goal_id: 1, style_id: null, style_name: null, period: 'daily', period_start: '2026-12-25', period_end: '2026-12-25',
  pnl_pct: '0', goal_pct: '30', limit_pct: '-24', goal_progress_pct: '0', risk_progress_pct: '0',
  goal_hit: false, limit_hit: false, trade_count: 0, avg_r: null, avg_r_min: null, avg_r_hit: null,
  max_trades_hit: null, period_type: 'outcome', show_on_dashboard: true, ...over,
})

const base = { capital: 55, riskDefaultPct: 12, guardCapPct: 15 }

describe('buildCockpit', () => {
  it('is green and shows the cap when everything fits the recommended risk', () => {
    const s = buildCockpit({ ...base, budget: budget(15), daily: goal() })
    expect(s.tone).toBe('ok')
    expect(s.recommended.amount).toBeCloseTo(6.6)
    expect(s.maxNow.pct).toBe(15)
  })

  it('asks to size down when the free budget is smaller than the usual risk', () => {
    const s = buildCockpit({ ...base, budget: budget(5, 10), daily: goal() })
    expect(s.tone).toBe('warn')
    expect(s.limitedBy).toBe('budget')
    expect(s.maxNow.pct).toBe(5)
  })

  it('counts the daily loss left from today\'s PnL and the limit', () => {
    const s = buildCockpit({ ...base, budget: budget(15), daily: goal({ pnl_pct: '-18' }) })
    expect(s.dailyLeft?.pct).toBe(6)
    expect(s.limitedBy).toBe('daily')
    expect(s.tone).toBe('warn')
  })

  it('tells to stop once the daily limit is hit, whatever the budget', () => {
    const s = buildCockpit({ ...base, budget: budget(15), daily: goal({ pnl_pct: '-25', limit_hit: true }) })
    expect(s.tone).toBe('stop')
    expect(s.maxNow.amount).toBe(0)
    expect(s.dailyLeft?.hit).toBe(true)
  })

  it('falls back to the recommended risk when no limit is known', () => {
    const s = buildCockpit({ capital: 55, riskDefaultPct: 12, guardCapPct: null, budget: null, daily: null })
    expect(s.tone).toBe('ok')
    expect(s.maxNow.pct).toBe(12)
  })
})

describe('pickDailyGoal', () => {
  it('prefers the global daily goal and ignores other periods', () => {
    const styled = goal({ goal_id: 2, style_id: 3 })
    const global = goal({ goal_id: 3 })
    const weekly = goal({ goal_id: 4, period: 'weekly' })
    expect(pickDailyGoal([weekly, styled, global])?.goal_id).toBe(3)
    expect(pickDailyGoal([weekly])).toBeNull()
  })
})
