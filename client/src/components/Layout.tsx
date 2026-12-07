import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { io } from 'socket.io-client'
import { NAV } from '../lib/nav'
import { useIdleTimeout } from '../lib/useIdleTimeout'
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

  return <div className="flex h-full">
    <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-2">Skip to content</a>
    <aside className={`${menuOpen ? 'block' : 'hidden'} fixed inset-y-0 z-40 w-60 shrink-0 border-e border-slate-200 bg-white lg:static lg:block`}>
      <div className="flex h-14 items-center gap-2 border-b px-4"><span className="grid h-8 w-8 place-items-center rounded-md bg-brand-600 font-bold text-white">+</span><span className="font-semibold">EHR</span></div>
      <nav aria-label="Main" className="space-y-0.5 p-2">
        {items.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/pharmacy' || n.to === '/billing' || n.to === '/admin/compliance'} onClick={() => setMenuOpen(false)}
          className={({ isActive }) => `block rounded-md px-3 py-2 text-sm ${isActive ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-700 hover:bg-slate-100'}`}>{t(n.labelKey)}</NavLink>)}
      </nav>
    </aside>
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4">
        <button className="rounded p-2 lg:hidden" aria-label="Menu" onClick={() => setMenuOpen(!menuOpen)}>☰</button>
        <div className="text-sm text-slate-600">{user.role_name}</div>
        <div className="flex items-center gap-3">
          {user.permissions.includes('alerts.broadcast') && <Button variant="danger" size="sm" onClick={() => setBroadcast(true)}>{t('sendAlert')}</Button>}
          <label className="sr-only" htmlFor="lang">{t('language')}</label>
          <select id="lang" value={i18n.language} onChange={(e) => setLang(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
            {LANGUAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <div className="relative">
            <button aria-expanded={bellOpen} onClick={() => setBellOpen(!bellOpen)} className="relative rounded p-2 hover:bg-slate-100">
              <span aria-hidden>🔔</span><span className="sr-only">{t('notifications')} </span>{notes.unread > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white">{notes.unread}<span className="sr-only"> unread</span></span>}
            </button>
            {bellOpen && <div className="absolute end-0 z-50 mt-2 w-80 rounded-lg border bg-white shadow-lg">
              <div className="flex items-center justify-between border-b px-3 py-2 text-sm font-medium">{t('notifications')}
                <button className="text-xs text-brand-600" onClick={() => dispatch(markAllRead())}>{t('markAllRead')}</button></div>
              <ul className="max-h-96 overflow-y-auto">
                {notes.rows.length === 0 && <li className="p-4 text-center text-sm text-slate-500">{t('noNotifications')}</li>}
                {notes.rows.map((n) => <li key={n.notification_id} className={`border-b px-3 py-2 text-sm ${n.is_read ? '' : 'bg-brand-50'}`}>
                  <button className="text-start" onClick={() => { setBellOpen(false); if (n.link) navigate(n.link); api.post(`/notifications/${n.notification_id}/read`) }}>
                    <div className={n.priority === 'high' ? 'font-medium text-red-700' : ''}>{n.message}</div>
                    <div className="text-xs text-slate-500">{fmtDateTime(n.created_at)}</div></button></li>)}
              </ul></div>}
          </div>
          <span className="hidden text-sm font-medium sm:inline">{user.full_name}</span>
          <Button variant="secondary" size="sm" onClick={() => dispatch(logout(undefined))}>{t('signOut')}</Button>
        </div>
      </header>
      <EmergencyBanner alerts={emergencies} onDismiss={(id) => setEmergencies((x) => x.filter((y) => y.notification_id !== id))} />
      {user.mfa_setup_required && <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">Your organization requires two-factor authentication. <NavLink className="font-medium underline" to="/account">Set it up now</NavLink>.</div>}
      <main id="main" className="flex-1 overflow-y-auto p-4 sm:p-6"><Suspense fallback={<p className="text-sm text-slate-500" role="status">Loading…</p>}><Outlet /></Suspense></main>
    </div>
    <BroadcastModal open={broadcast} onClose={() => setBroadcast(false)} />
    {secondsLeft !== null && <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-900/50" role="alertdialog" aria-live="assertive">
      <div className="w-full max-w-sm rounded-lg bg-white p-6 text-center shadow-xl">
        <p className="mb-4">{t('idleWarning', { seconds: secondsLeft })}</p>
        <Button onClick={() => { stay(); api.get('/auth/me') }}>{t('stayLoggedIn')}</Button>
      </div></div>}
  </div>
}
