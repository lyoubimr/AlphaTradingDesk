// Money formatting for Analytics — always shows the profile currency (no hard-coded "$").

const SYMBOLS: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', CHF: 'CHF ' }

export interface MoneyOpts {
  /** Prefix + / - (default true) */
  signed?: boolean
  /** Fixed decimals; default: none for |v| ≥ 100, two below */
  decimals?: number
}

export function formatMoney(value: number, currency?: string | null, opts: MoneyOpts = {}): string {
  const { signed = true } = opts
  const decimals = opts.decimals ?? (Math.abs(value) >= 100 ? 0 : 2)
  const code = (currency ?? '').toUpperCase()
  const symbol = code ? (SYMBOLS[code] ?? `${code} `) : ''
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : ''
  const body = Math.abs(value).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })
  return `${sign}${symbol}${body}`
}
