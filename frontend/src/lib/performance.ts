// Performance on invested capital: deposits are not profit, withdrawals are not loss.

/** Capital actually put in the account = starting capital + net deposits. */
export function investedCapital(capitalStart: number, totalDeposited: number): number {
  return capitalStart + totalDeposited
}

/** P&L and % return of the account, excluding deposits / withdrawals. */
export function accountPerformance(
  capitalCurrent: number,
  capitalStart: number,
  totalDeposited: number,
): { pnl: number; pct: number } {
  const invested = investedCapital(capitalStart, totalDeposited)
  const pnl = capitalCurrent - invested
  return { pnl, pct: invested > 0 ? (pnl / invested) * 100 : 0 }
}
