// Compact multi-select of strategies (chips) — used to (re)attach strategies to an existing trade.

import { cn } from '../../lib/cn'
import type { Strategy } from '../../types/api'

interface Props {
  strategies: Strategy[]
  value: number[]
  onChange: (ids: number[]) => void
}

export function StrategyPicker({ strategies, value, onChange }: Props) {
  // Keep archived strategies already linked to the trade visible so they can be removed
  const visible = strategies.filter((s) => s.status === 'active' || value.includes(s.id))

  if (visible.length === 0) {
    return <p className="text-[11px] text-slate-600">No strategies available for this profile.</p>
  }

  const toggle = (id: number) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

  return (
    <div className="flex flex-wrap gap-1.5">
      {visible.map((s) => {
        const selected = value.includes(s.id)
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => toggle(s.id)}
            className={cn(
              'inline-flex items-center gap-1 px-2.5 py-1.5 sm:py-1 rounded-lg border text-[11px] font-medium transition-colors',
              selected
                ? 'bg-brand-600/25 border-brand-500/50 text-brand-300'
                : 'bg-surface-700 border-surface-600 text-slate-400 hover:text-slate-200',
              s.status !== 'active' && 'opacity-60',
            )}
          >
            {s.emoji && <span>{s.emoji}</span>}
            {s.name}
            {s.profile_id === null && <span className="text-[9px] text-slate-500">global</span>}
          </button>
        )
      })}
    </div>
  )
}
