import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import { ThemeProvider, toThemeId, useTheme } from '../context/ThemeContext'

function Probe() {
  const { theme, defaultTheme, setDefaultTheme, setProfileTheme } = useTheme()
  return (
    <div>
      <span data-testid="theme">{theme}</span>
      <span data-testid="default">{defaultTheme}</span>
      <button onClick={() => setDefaultTheme('graphite')}>default-graphite</button>
      <button onClick={() => setProfileTheme('moon')}>profile-moon</button>
      <button onClick={() => setProfileTheme(null)}>profile-none</button>
    </div>
  )
}

describe('profile theme precedence', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.removeAttribute('data-theme')
  })

  it('applies the profile theme over the app default, and falls back when it is cleared', () => {
    render(<ThemeProvider><Probe /></ThemeProvider>)
    act(() => screen.getByText('default-graphite').click())
    expect(screen.getByTestId('theme').textContent).toBe('graphite')

    act(() => screen.getByText('profile-moon').click())
    expect(screen.getByTestId('theme').textContent).toBe('moon')
    expect(document.documentElement.getAttribute('data-theme')).toBe('moon')
    // the app default is untouched by the profile theme
    expect(screen.getByTestId('default').textContent).toBe('graphite')

    act(() => screen.getByText('profile-none').click())
    expect(screen.getByTestId('theme').textContent).toBe('graphite')
  })

  it('ignores theme ids it does not know', () => {
    expect(toThemeId('emerald')).toBe('emerald')
    expect(toThemeId('nope')).toBeNull()
    expect(toThemeId(null)).toBeNull()
  })
})
