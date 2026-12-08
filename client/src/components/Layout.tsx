import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { io } from 'socket.io-client'
import { Bell, LogOut, Menu, Moon, Siren, Sun } from 'lucide-react'
import { BrandLogo } from './BrandLogo'
import { NAV, NAV_GROUPS, type NavItem } from '../lib/nav'
import { useIdleTimeout } from '../lib/useIdleTimeout'
import { useTheme } from '../lib/theme'
import { LANGUAGES } from '../lib/i18n'
import { loadBillingConfig } from '../pages/billing/billing-lib'
import { api } from '../lib/api'
import { logout } from '../store/auth'
import { fetchNotifications, markAllRead, received } from '../store/notifications'
import { useAppDispatch, useAppSelector } from '../store'
import { Button, fmtDateTime } from './ui'
import { BroadcastModal, EmergencyBanner } from './EmergencyAlerts'

export default function Layout() {
  const { t, i18n } = useTranslation()
  const user = useAppSelector((s) => s.auth.user)!
  const notes = useAppSelector((s) => s.notifications)
  const dispatch = useAppDispatch()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const [bellOpen, setBellOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [emergencies, setEmergencies] = useState<{ notification_id: number; message: string; at: string }[]>([])
  const [broadcast, setBroadcast] = useState(false)
  const { secondsLeft, stay } = useIdleTimeout(user.idle_timeout_minutes, () => dispatch(logout(t('sessionTimedOut'))))

  useEffect(() => {
    dispatch(fetchNotifications())
    loadBillingConfig()
    const socket = io({ path: '/api/socket.io', withCredentials: true })
    socket.on('notification', (n) => dispatch(received(n)))
    socket.on('emergency', (e) => setEmergencies((x) => [...x.filter((y) => y.notification_id !== e.notification_id), e]))
    return () => { socket.disconnect() }
  }, [dispatch])

  const items = NAV.filter((n) => (!n.perms || n.perms.some((p) => user.permissions.includes(p))) && (!n.roles || n.roles.includes(user.role)))
  const setLang = (l: string) => { i18n.changeLanguage(l); localStorage.setItem('lang', l) }
  const link = (n: NavItem) => <NavLink key={n.to} to={n.to} end={n.to === '/pharmacy' || n.to === '/billing' || n.to === '/admin/compliance'} onClick={() => setMenuOpen(false)}
    className={({ isActive }) => `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${isActive ? 'bg-nav-active font-medium text-white shadow-pill' : 'text-sidebar-ink hover:bg-sidebar-hover hover:text-sidebar-hover-ink'}`}>
    <n.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} aria-hidden /><span className="truncate">{t(n.labelKey)}</span></NavLink>

  return <div className="flex h-full">
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-2">Skip to content</a>
    <aside className={`${menuOpen ? 'flex' : 'hidden'} fixed inset-y-0 z-40 w-64 shrink-0 flex-col border-e border-sidebar-line bg-sidebar lg:static lg:flex`}>
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-sidebar-line px-4">
        <BrandLogo variant="compact" /></div>
      <nav aria-label="Main" className="sidebar-scroll flex-1 overflow-y-auto px-3 py-3">
        {NAV_GROUPS.map((g) => { const group = items.filter((n) => n.group === g.key); if (!group.length) return null
          return <div key={g.key} className={g.labelKey ? 'mt-5 first:mt-0' : ''}>
            {g.labelKey && <div className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">{t(g.labelKey)}</div>}
            <div className="space-y-0.5">{group.map(link)}</div></div> })}
      </nav>
      <div className="shrink-0 space-y-0.5 border-t border-sidebar-line px-3 py-3">{items.filter((n) => n.group === 'account').map(link)}</div>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-chrome px-4">
        <button className="rounded-md p-2 text-ink-2 hover:bg-slate-200 lg:hidden" aria-label="Menu" onClick={() => setMenuOpen(!menuOpen)}><Menu className="h-5 w-5" strokeWidth={1.75} aria-hidden /></button>
        <div className="text-sm font-medium text-ink-2">{user.role_name}</div>
        <div className="flex items-center gap-3">
          {user.permissions.includes('alerts.broadcast') && <Button variant="danger-soft" size="sm" onClick={() => setBroadcast(true)}><Siren className="h-4 w-4" strokeWidth={1.75} aria-hidden />{t('sendAlert')}</Button>}
          <label className="sr-only" htmlFor="lang">{t('language')}</label>
          <select id="lang" value={i18n.language} onChange={(e) => setLang(e.target.value)} className="rounded-md border border-line bg-surface px-2 py-1 text-sm text-ink-2">
            {LANGUAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button type="button" onClick={toggleTheme} aria-pressed={theme === 'dark'} aria-label={t(theme === 'dark' ? 'themeLight' : 'themeDark')} title={t(theme === 'dark' ? 'themeLight' : 'themeDark')}
            className="group rounded-md p-2 text-ink-2 transition-colors hover:bg-slate-200 hover:text-brand-700">
            {theme === 'dark'
              ? <Sun className="h-5 w-5 transition-transform duration-200 group-hover:rotate-45" strokeWidth={1.75} aria-hidden />
              : <Moon className="h-5 w-5 transition-transform duration-200 group-hover:-rotate-12" strokeWidth={1.75} aria-hidden />}
          </button>
          <div className="relative">
            <button aria-expanded={bellOpen} onClick={() => setBellOpen(!bellOpen)} className="relative rounded-md p-2 text-ink-2 hover:bg-slate-200 hover:text-brand-700">
              <Bell className="h-5 w-5" strokeWidth={1.75} aria-hidden /><span className="sr-only">{t('notifications')} </span>{notes.unread > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-crit-solid px-1.5 text-[10px] font-bold text-white tabular-nums">{notes.unread}<span className="sr-only"> unread</span></span>}
            </button>
            {bellOpen && <div className="absolute end-0 z-50 mt-2 w-80 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
              <div className="flex items-center justify-between border-b border-line bg-chrome px-3 py-2 text-sm font-medium text-ink">{t('notifications')}
                <button className="text-xs text-brand-600" onClick={() => dispatch(markAllRead())}>{t('markAllRead')}</button></div>
              <ul className="max-h-96 overflow-y-auto">
                {notes.rows.length === 0 && <li className="p-4 text-center text-sm text-ink-muted">{t('noNotifications')}</li>}
                {notes.rows.map((n) => <li key={n.notification_id} className={`border-b border-line px-3 py-2 text-sm hover:bg-brand-50 ${n.is_read ? '' : 'bg-brand-50/70'}`}>
                  <button className="text-start" onClick={() => { setBellOpen(false); if (n.link) navigate(n.link); api.post(`/notifications/${n.notification_id}/read`) }}>
                    <div className={n.priority === 'high' ? 'font-medium text-crit' : 'text-ink'}>{n.message}</div>
                    <div className="text-xs text-ink-muted">{fmtDateTime(n.created_at)}</div></button></li>)}
              </ul></div>}
          </div>
          <span className="hidden items-center gap-2 text-sm font-medium text-ink sm:inline-flex"><span aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{user.full_name.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>{user.full_name}</span>
          <Button variant="secondary" size="sm" onClick={() => dispatch(logout(undefined))}><LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden />{t('signOut')}</Button>
        </div>
      </header>
      <EmergencyBanner alerts={emergencies} onDismiss={(id) => setEmergencies((x) => x.filter((y) => y.notification_id !== id))} />
      {user.mfa_setup_required && <div className="border-b border-warn-line bg-warn-bg px-4 py-2 text-sm text-amber-900">Your organization requires two-factor authentication. <NavLink className="font-medium underline" to="/account">Set it up now</NavLink>.</div>}
      <main id="main" className="flex-1 overflow-y-auto bg-canvas p-4 sm:p-6"><Suspense fallback={<p className="text-sm text-ink-muted" role="status">Loading…</p>}><Outlet /></Suspense></main>
    </div>
    <BroadcastModal open={broadcast} onClose={() => setBroadcast(false)} />
    {secondsLeft !== null && <div className="fixed inset-0 z-[60] grid place-items-center bg-black/50" role="alertdialog" aria-live="assertive">
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6 text-center shadow-xl">
        <p className="mb-4">{t('idleWarning', { seconds: secondsLeft })}</p>
        <Button onClick={() => { stay(); api.get('/auth/me') }}>{t('stayLoggedIn')}</Button>
      </div></div>}
  </div>
}
