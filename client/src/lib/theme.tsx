import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

/** Light ("Cerulean Air") / dark ("Clinical Night Shift") theme. public/theme-init.js applies the saved value before React loads. */
export type Theme = 'light' | 'dark'
const STORAGE_KEY = 'theme'

const readTheme = (): Theme => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light')

function applyTheme(theme: Theme, animate: boolean) {
  const root = document.documentElement
  if (animate) root.classList.add('theme-transition')
  root.setAttribute('data-theme', theme)
  root.style.colorScheme = theme
  root.style.backgroundColor = '' // hand the canvas colour back to CSS (theme-init.js set it inline)
}

interface ThemeValue { theme: Theme; setTheme: (t: Theme) => void; toggleTheme: () => void }
const ThemeContext = createContext<ThemeValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readTheme)
  const timer = useRef<number | undefined>(undefined)

  const setTheme = useCallback((t: Theme) => {
    applyTheme(t, true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => document.documentElement.classList.remove('theme-transition'), 250)
    try { localStorage.setItem(STORAGE_KEY, t) } catch { /* storage blocked: theme still applies for this session */ }
    setThemeState(t)
  }, [])

  // Keep other open tabs in step when the theme is changed in one of them.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === STORAGE_KEY) { const t: Theme = e.newValue === 'dark' ? 'dark' : 'light'; applyTheme(t, true); setThemeState(t) } }
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('storage', onStorage); window.clearTimeout(timer.current) }
  }, [])

  const value = useMemo(() => ({ theme, setTheme, toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark') }), [theme, setTheme])
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>')
  return ctx
}
