import { describe, it, expect } from 'vitest'
import { parseAISummary, splitInline, splitLead } from '../pages/analytics/components/parseAISummary'

const NEW_FORMAT = `## ✅ What's working
- 🌞 **Fib 0.618 retest** — 6 trades, 66.7% WR.
- 💰 **Profit factor** — 5.03 over 13 trades.
## ⚠️ What needs fixing
- 📉 **Intraday** — 9 trades, 22.2% WR.
## 🎯 Actions
1. 🔄 **Cut intraday size** — 22.2% WR over 9 trades.
2. 🧭 **Review losers** — 4 tagged bad_entry.
## 🔎 Too early to tell
- 🐺 **Wolf trendline** — 2 trades, keep tracking.`

describe('parseAISummary', () => {
  it('splits the new format into toned sections', () => {
    const sections = parseAISummary(NEW_FORMAT)
    expect(sections.map(s => s.tone)).toEqual(['good', 'bad', 'action', 'watch'])
    expect(sections[0].items).toHaveLength(2)
    expect(sections[2].items.every(i => i.ordered)).toBe(true)
    expect(sections[0].items[0].ordered).toBe(false)
  })

  it('keeps legacy **bold-line** headings working', () => {
    const legacy = `**✅ What's working**\n- 🌞 **Fib** – 3 trades\n\n**🎯 Actions to take**\n- 🔄 do it`
    const sections = parseAISummary(legacy)
    expect(sections.map(s => s.tone)).toEqual(['good', 'action'])
    expect(sections[0].title).not.toContain('**')
  })

  it('drops empty sections and horizontal rules, keeps plain text', () => {
    const sections = parseAISummary('## ✅ Empty\n---\n## 🎯 Actions\nJust text')
    expect(sections).toHaveLength(1)
    expect(sections[0].items[0].text).toBe('Just text')
  })

  it('reads actions where the model glued the number to the emoji, and keeps plain "- 5 trades" bullets', () => {
    const glued = `#### 🎯 Actions\n- 1🔹 **Cap risk at 15%** – eliminates the 6 trades.\n- 2🔹 **Skip Weekend** – prevents the loss.\n## ⚠️ Fix\n- 5 trades lost more than 30%`
    const [actions, fix] = parseAISummary(glued)
    expect(actions.tone).toBe('action')
    expect(actions.items.every(i => i.ordered)).toBe(true)
    expect(actions.items[0].text.startsWith('🔹 **Cap risk at 15%**')).toBe(true)
    expect(fix.items[0]).toEqual({ ordered: false, text: '5 trades lost more than 30%' })
  })

  it('reads the verdict section', () => {
    const [verdict] = parseAISummary('## 🧭 Verdict\nThe account lost 49.51 over 33 trades.')
    expect(verdict.tone).toBe('verdict')
  })
})

describe('splitLead', () => {
  it('separates emoji, bold title and explanation whatever the dash used', () => {
    expect(splitLead('🔹 **Cap risk** – cuts the 118.21 loss')).toEqual({
      emoji: '🔹', title: 'Cap risk', rest: 'cuts the 118.21 loss',
    })
    expect(splitLead('**Rule**: why')).toEqual({ emoji: '', title: 'Rule', rest: 'why' })
    expect(splitLead('no bold here')).toBeNull()
  })
})

describe('splitInline', () => {
  it('separates bold and plain segments', () => {
    expect(splitInline('a **b** c')).toEqual([
      { bold: false, text: 'a ' },
      { bold: true, text: 'b' },
      { bold: false, text: ' c' },
    ])
  })

  it('returns a single plain segment when there is no bold', () => {
    expect(splitInline('plain')).toEqual([{ bold: false, text: 'plain' }])
  })
})
