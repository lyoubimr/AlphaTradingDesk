// ── ProfileThemeSync ──────────────────────────────────────────────────────
// Applies the active profile's own theme (or none, so the app default shows).
// Renders nothing — mounted once inside <ProfileProvider>.

import { useEffect } from 'react'
import { useProfile } from './ProfileContext'
import { toThemeId, useTheme } from './ThemeContext'

export function ProfileThemeSync() {
  const { activeProfile } = useProfile()
  const { setProfileTheme } = useTheme()
  const profileTheme = toThemeId(activeProfile?.theme)

  useEffect(() => {
    setProfileTheme(profileTheme)
  }, [profileTheme, setProfileTheme])

  return null
}
