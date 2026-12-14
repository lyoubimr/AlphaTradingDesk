// Renders an AI summary as titled cards (no raw Markdown symbols shown).
// Actions get numbered cards: the rule on top, the reason underneath.
import { parseAISummary, splitInline, splitLead, type SummaryItem, type SummaryTone } from './parseAISummary'

const TONE_STYLES: Record<SummaryTone, { card: string; title: string }> = {
  good: { card: 'border-l-emerald-500/70', title: 'text-emerald-300' },
  bad: { card: 'border-l-amber-500/70', title: 'text-amber-300' },
  action: { card: 'border-l-violet-500/70', title: 'text-violet-300' },
  watch: { card: 'border-l-slate-500/60', title: 'text-slate-400' },
  verdict: { card: 'border-l-sky-500/70', title: 'text-sky-300' },
  neutral: { card: 'border-l-surface-600', title: 'text-slate-300' },
}

function Inline({ text }: { text: string }) {
  return (
    <>
      {splitInline(text).map((seg, k) =>
        seg.bold
          ? <strong key={k} className="font-semibold text-slate-100">{seg.text}</strong>
          : <span key={k}>{seg.text}</span>,
      )}
    </>
  )
}

function ActionCard({ item, index }: { item: SummaryItem; index: number }) {
  const lead = splitLead(item.text)
  return (
    <li className="flex gap-3 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3.5 py-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-violet-600/40 text-sm font-bold text-violet-100">
        {index + 1}
      </span>
      <div className="min-w-0">
        {lead ? (
          <>
            <p className="text-sm font-semibold leading-snug text-slate-100">
              {lead.emoji && <span className="mr-1.5">{lead.emoji}</span>}{lead.title}
            </p>
            {lead.rest && <p className="mt-1 text-xs leading-relaxed text-slate-400">{lead.rest}</p>}
          </>
        ) : (
          <p className="text-sm leading-relaxed text-slate-200"><Inline text={item.text} /></p>
        )}
      </div>
    </li>
  )
}

function BulletRow({ item }: { item: SummaryItem }) {
  const lead = splitLead(item.text)
  if (!lead) {
    return <li className="text-sm leading-relaxed text-slate-300"><Inline text={item.text} /></li>
  }
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 w-5 shrink-0 text-center text-base leading-none">{lead.emoji || '•'}</span>
      <div className="min-w-0 text-sm leading-relaxed">
        <span className="font-semibold text-slate-100">{lead.title}</span>
        {lead.rest && <span className="text-slate-400"> — {lead.rest}</span>}
      </div>
    </li>
  )
}

export function AIInsightBody({ summary }: { summary: string }) {
  const sections = parseAISummary(summary)

  return (
    <div className="space-y-3">
      {sections.map((section, i) => {
        const style = TONE_STYLES[section.tone]
        const isAction = section.tone === 'action'
        return (
          <section
            key={`${section.title}-${i}`}
            className={`rounded-xl border border-surface-700/60 border-l-4 ${style.card} bg-surface-900/60 px-4 py-3`}
          >
            {section.title && (
              <h4 className={`text-xs font-semibold uppercase tracking-wide mb-2.5 ${style.title}`}>
                {section.title}
              </h4>
            )}
            <ul className={isAction ? 'space-y-2' : 'space-y-2.5'}>
              {section.items.map((item, j) =>
                isAction
                  ? <ActionCard key={j} item={item} index={j} />
                  : section.tone === 'verdict'
                    ? <li key={j} className="text-sm leading-relaxed text-slate-200"><Inline text={item.text} /></li>
                    : <BulletRow key={j} item={item} />,
              )}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
