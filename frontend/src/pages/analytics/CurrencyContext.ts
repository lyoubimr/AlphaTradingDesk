import { createContext, useContext } from 'react'
import { formatMoney, type MoneyOpts } from './money'

/** Profile currency (e.g. "EUR"), provided once by PerformancePage. */
export const CurrencyContext = createContext<string | null>(null)

/** Returns a formatter bound to the active profile currency. */
export function useMoney(): (value: number, opts?: MoneyOpts) => string {
  const currency = useContext(CurrencyContext)
  return (value, opts) => formatMoney(value, currency, opts)
}
