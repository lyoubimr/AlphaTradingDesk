// ── ThemeContext ──────────────────────────────────────────────────────────
// Two layers decide the colour theme (applied as data-theme="<id>" on <html>):
//   1. the ACTIVE PROFILE's own theme (profiles.theme, set in the DB) — wins when present,
//      so each account is recognisable at a glance;
//   2. the APP DEFAULT theme (localStorage) — used by profiles without a theme.
//
// Available themes:
//   indigo   → Indigo Night   (default, original brand)
//   amber    → Amber Desert   (golden, warm dark surfaces)
//   cyan     → Cyan Terminal  (cyan-sky, true-black terminal surfaces)
//   night    → Night Black    (pure black, OLED-friendly)
//   obsidian → Obsidian Gold  (obsidian-black + refined gold, Bloomberg terminal)
//   aurora   → Aurora         (deep space purple + electric violet)
//   graphite → Graphite       (gunmetal neutral + vivid lime, algo/quant)
//   emerald  → Emerald        (deep forest + vivid emerald)
//   rose     → Rose           (wine black + rose red)
//   moon     → Moon           (midnight navy + moonlight blue)

import {
  createContext,
  useContext,
  useState,
  useEffect,
  type ReactNode,
} from 'react'

// ── Types ─────────────────────────────────────────────────────────────────

export type ThemeId =
  | 'indigo' | 'amber' | 'cyan' | 'night' | 'obsidian'
  | 'aurora' | 'graphite' | 'emerald' | 'rose' | 'moon'

export interface ThemeMeta {
  id: ThemeId
  label: string
  emoji: string
  description: string
  /** Preview swatch hex (brand-500 equivalent) */
  swatch: string
}

// eslint-disable-next-line react-refresh/only-export-components
export const THEMES: ThemeMeta[] = [
  { id: 'indigo',   label: 'Indigo Night',  emoji: '🌌', swatch: '#6366f1', description: 'Default deep-indigo — focused, professional' },
  { id: 'amber',    label: 'Amber Desert',  emoji: '🏜️', swatch: '#f59e0b', description: 'Warm gold — desert warmth, patience, wealth' },
  { id: 'cyan',     label: 'Cyan Terminal', emoji: '💻', swatch: '#06b6d4', description: 'Matrix cyan — precision, algorithmic mindset' },
  { id: 'night',    label: 'Night Black',   emoji: '🌑', swatch: '#f8fafc', description: 'Pure black — maximum contrast, OLED-friendly' },
  { id: 'obsidian', label: 'Obsidian Gold', emoji: '🏆', swatch: '#ca8a04', description: 'Obsidian-black + refined gold — institutional terminal' },
  { id: 'aurora',   label: 'Aurora',        emoji: '🔮', swatch: '#a855f7', description: 'Deep space purple + electric violet — cosmic precision' },
  { id: 'graphite', label: 'Graphite',      emoji: '⚡', swatch: '#84cc16', description: 'Gunmetal black + vivid lime — raw algorithmic power' },
  { id: 'emerald',  label: 'Emerald',       emoji: '🌿', swatch: '#10b981', description: 'Deep forest + emerald — calm growth, steady hands' },
  { id: 'rose',     label: 'Rose',          emoji: '🌹', swatch: '#f43f5e', description: 'Wine black + rose red — bold, high-alert focus' },
  { id: 'moon',     label: 'Moon',          emoji: '🌙', swatch: '#38bdf8', description: 'Midnight navy + moonlight blue — quiet, no pressure' },
]

// eslint-disable-next-line react-refresh/only-export-components
export function toThemeId(value: string | null | undefined): ThemeId | null {
  return THEMES.some((t) => t.id === value) ? (value as ThemeId) : null
}

const LS_KEY = 'atd_theme'
const DEFAULT_THEME: ThemeId = 'indigo'

// ── Context shape ─────────────────────────────────────────────────────────

interface ThemeContextValue {
  /** Theme actually applied: the active profile's, else the app default */
  theme: ThemeId
  /** App default theme (browser-local) */
  defaultTheme: ThemeId
  setDefaultTheme: (id: ThemeId) => void
  /** Theme of the active profile, set by ProfileThemeSync (null = none) */
  setProfileTheme: (id: ThemeId | null) => void
  themes: ThemeMeta[]
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

// ── Provider ──────────────────────────────────────────────────────────────

function applyTheme(id: ThemeId) {
  const html = document.documentElement
  html.removeAttribute('data-theme')
  if (id !== DEFAULT_THEME) {
    html.setAttribute('data-theme', id)
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [defaultTheme, _setDefaultTheme] = useState<ThemeId>(
    () => toThemeId(localStorage.getItem(LS_KEY)) ?? DEFAULT_THEME,
  )
  const [profileTheme, setProfileTheme] = useState<ThemeId | null>(null)

  const theme = profileTheme ?? defaultTheme

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const setDefaultTheme = (id: ThemeId) => {
    localStorage.setItem(LS_KEY, id)
    _setDefaultTheme(id)
  }

  return (
    <ThemeContext.Provider value={{ theme, defaultTheme, setDefaultTheme, setProfileTheme, themes: THEMES }}>
      {children}
    </ThemeContext.Provider>
  )
}

// ── Hook ──────────────────────────────────────────────────────────────────

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider')
  return ctx
}
