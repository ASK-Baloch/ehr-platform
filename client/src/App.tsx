import { useEffect, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Login from './pages/auth/Login'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import Dashboard from './pages/Dashboard'
import Account from './pages/account/Account'
import Users from './pages/admin/Users'
import Roles from './pages/admin/Roles'
import Departments from './pages/admin/Departments'
import Settings from './pages/admin/Settings'
import AuditLogs from './pages/admin/AuditLogs'
import { setUnauthorizedHandler } from './lib/api'
import { fetchMe, sessionEnded } from './store/auth'
import { store, useAppDispatch, useAppSelector } from './store'

function RequireAuth({ children, perms }: { children: ReactNode; perms?: string[] }) {
  const { user, status } = useAppSelector((s) => s.auth)
  if (status !== 'ready') return <div className="grid h-full place-items-center text-slate-500">Loading…</div>
  if (!user) return <Navigate to="/login" replace />
  if (perms && !perms.some((p) => user.permissions.includes(p))) return <div className="p-8 text-center"><h1 className="text-lg font-semibold">Access denied</h1><p className="text-slate-600">Your role does not include this area.</p></div>
  return <>{children}</>
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { user, status } = useAppSelector((s) => s.auth)
  if (status === 'ready' && user) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

setUnauthorizedHandler((reason) => store.dispatch(sessionEnded(reason)))

export default function App() {
  const dispatch = useAppDispatch()
  useEffect(() => { dispatch(fetchMe()) }, [dispatch])
  return <BrowserRouter>
    <Routes>
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/account" element={<Account />} />
        <Route path="/admin/users" element={<RequireAuth perms={['users.manage']}><Users /></RequireAuth>} />
        <Route path="/admin/roles" element={<RequireAuth perms={['users.manage', 'roles.manage']}><Roles /></RequireAuth>} />
        <Route path="/admin/departments" element={<RequireAuth perms={['departments.manage']}><Departments /></RequireAuth>} />
        <Route path="/admin/settings" element={<RequireAuth perms={['settings.manage']}><Settings /></RequireAuth>} />
        <Route path="/admin/audit" element={<RequireAuth perms={['audit.view']}><AuditLogs /></RequireAuth>} />
        {['/admin', '/doctor', '/nurse', '/reception', '/pharmacy', '/lab', '/portal'].map((p) => <Route key={p} path={p} element={<Navigate to="/dashboard" replace />} />)}
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  </BrowserRouter>
}
