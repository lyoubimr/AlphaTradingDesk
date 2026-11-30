// ── useRiskCalc ───────────────────────────────────────────────────────────
// Pure reactive risk calculator — Fixed Fractional formula.
//
// Formulas:
//   risk_amount  = capital × (risk_pct / 100)
//   units        = risk_amount / |entry - stop_loss|
//   lot_size     = units                                         (Crypto, CFD without contract_size)
//   lot_size     = max(round(units / contract_size, 2), min_lot)  (CFD with contract_size)
//
// Returns null values when inputs are incomplete or invalid.

import { useMemo } from 'react'

export interface RiskCalcInput {
  capital: number | null        // profile.capital_current (numeric)
  risk_pct: number | null       // e.g. 2.0
  entry: number | null
  stop_loss: number | null
  contract_size?: number | null // CFD units per 1.0 lot (XAUUSD = 100)
  min_lot?: number | null
}

export interface RiskCalcResult {
  risk_amount: number | null    // in account currency
  lot_size: number | null       // units / lots (rounded to the broker step for CFD)
  units: number | null          // exact underlying units (risk / SL distance)
  lot_risk: number | null       // real loss at SL with the rounded CFD lot (null otherwise)
  risk_reward: number | null    // filled externally when TP is provided
  sl_distance: number | null    // |entry - stop_loss|
  valid: boolean
}

export function useRiskCalc({
  capital,
  risk_pct,
  entry,
  stop_loss,
  contract_size,
  min_lot,
}: RiskCalcInput): RiskCalcResult {
  return useMemo(() => {
    const empty: RiskCalcResult = {
      risk_amount: null,
      lot_size: null,
      units: null,
      lot_risk: null,
      risk_reward: null,
      sl_distance: null,
      valid: false,
    }

    if (
      capital == null || capital <= 0 ||
      risk_pct == null || risk_pct <= 0 ||
      entry == null || entry <= 0 ||
      stop_loss == null || stop_loss <= 0
    ) return empty

    const sl_distance = Math.abs(entry - stop_loss)
    if (sl_distance === 0) return empty

    const risk_amount = capital * (risk_pct / 100)
    const units       = risk_amount / sl_distance

    if (contract_size != null && contract_size > 0) {
      const lot_size = Math.max(Math.round((units / contract_size) * 100) / 100, min_lot ?? 0.01)
      return {
        risk_amount,
        lot_size,
        units,
        lot_risk: lot_size * contract_size * sl_distance,
        risk_reward: null,
        sl_distance,
        valid: true,
      }
    }

    return {
      risk_amount,
      lot_size: units,
      units,
      lot_risk: null,
      risk_reward: null,   // caller fills this from TP price
      sl_distance,
      valid: true,
    }
  }, [capital, risk_pct, entry, stop_loss, contract_size, min_lot])
}
