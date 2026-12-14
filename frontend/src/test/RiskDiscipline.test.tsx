import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { RiskDiscipline } from '../pages/analytics/components/DisciplineBlocks'
import { CurrencyContext } from '../pages/analytics/CurrencyContext'
import type { RiskProfile } from '../types/api'

const DATA: RiskProfile = {
  plan_pct: 12,
  avg_pct: 30,
  max_pct: 48.2,
  over_plan_count: 2,
  trades: 3,
  buckets: [],
  points: [
    { trade_id: 10, date: '2026-12-08', pair: 'XAUUSD', direction: 'LONG', risk_pct: 9.5, pnl: 24.75, r_multiple: 0.8 },
    { trade_id: 11, date: '2026-12-09', pair: 'EURUSD', direction: 'LONG', risk_pct: 48.2, pnl: -101.66, r_multiple: -1.1 },
    { trade_id: 12, date: '2026-12-13', pair: 'BTCUSD', direction: 'SHORT', risk_pct: 20.9, pnl: -30.11, r_multiple: -1.17 },
  ],
}

describe('RiskDiscipline tooltip', () => {
  it('shows the trade details instantly on hover and hides them on leave', () => {
    const { container } = render(<RiskDiscipline data={DATA} />)
    expect(screen.queryByText('EURUSD')).toBeNull()

    const columns = container.querySelectorAll('div.cursor-pointer')
    expect(columns).toHaveLength(3)
    fireEvent.mouseEnter(columns[1])

    expect(screen.getByText('EURUSD')).toBeTruthy()
    expect(screen.getByText('LONG')).toBeTruthy()
    expect(screen.getByText('#11 · 2026-12-09')).toBeTruthy()
    expect(screen.getByText('48.2% (plan 12%)')).toBeTruthy()
    expect(screen.getByText('-101.66 · -1.10R')).toBeTruthy()

    fireEvent.mouseLeave(container.querySelector('div.relative.pt-20') as Element)
    expect(screen.queryByText('EURUSD')).toBeNull()
  })

  it('pins the tooltip on click for touch screens', () => {
    const { container } = render(<RiskDiscipline data={DATA} />)
    const columns = container.querySelectorAll('div.cursor-pointer')
    fireEvent.click(columns[2])
    expect(screen.getByText('BTCUSD')).toBeTruthy()
    fireEvent.click(columns[2])
    expect(screen.queryByText('BTCUSD')).toBeNull()
  })

  it('shows the profile currency on money figures', () => {
    const { container } = render(
      <CurrencyContext.Provider value="EUR"><RiskDiscipline data={DATA} /></CurrencyContext.Provider>,
    )
    fireEvent.mouseEnter(container.querySelectorAll('div.cursor-pointer')[1])
    expect(screen.getByText('-€101.66 · -1.10R')).toBeTruthy()
  })
})
