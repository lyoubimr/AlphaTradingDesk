import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useRiskCalc } from '../hooks/useRiskCalc'

const gold = { capital: 118.03, risk_pct: 9.32, entry: 3642.0, stop_loss: 3635.87 }

describe('useRiskCalc', () => {
  it('gold with 100 oz contract gives 0.02 lot, not 1.79', () => {
    const { result } = renderHook(() => useRiskCalc({ ...gold, contract_size: 100, min_lot: 0.01 }))
    expect(result.current.lot_size).toBe(0.02)
    expect(result.current.units).toBeCloseTo(1.794, 2)
    expect(result.current.lot_risk).toBeCloseTo(12.26, 2)
  })

  it('floors the CFD lot at min_lot', () => {
    const { result } = renderHook(() =>
      useRiskCalc({ capital: 100, risk_pct: 1, entry: 3600, stop_loss: 3500, contract_size: 100, min_lot: 0.01 }),
    )
    expect(result.current.lot_size).toBe(0.01)
  })

  it('without contract_size keeps units as lot size (crypto)', () => {
    const { result } = renderHook(() => useRiskCalc({ ...gold }))
    expect(result.current.lot_size).toBeCloseTo(1.794, 2)
    expect(result.current.lot_risk).toBeNull()
  })
})
