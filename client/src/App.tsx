import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import Login from './pages/auth/Login'
import { setUnauthorizedHandler } from './lib/api'
import { fetchMe, sessionEnded } from './store/auth'
import { store, useAppDispatch, useAppSelector } from './store'

// N-002: each screen is its own chunk, so the first page loads only what it needs.
const ForgotPassword = lazy(() => import('./pages/auth/ForgotPassword'))
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Account = lazy(() => import('./pages/account/Account'))
const Users = lazy(() => import('./pages/admin/Users'))
const Roles = lazy(() => import('./pages/admin/Roles'))
const Departments = lazy(() => import('./pages/admin/Departments'))
const Settings = lazy(() => import('./pages/admin/Settings'))
const AuditLogs = lazy(() => import('./pages/admin/AuditLogs'))
const PatientList = lazy(() => import('./pages/patients/PatientList'))
const RegisterPatient = lazy(() => import('./pages/patients/RegisterPatient'))
const PatientChart = lazy(() => import('./pages/patients/PatientChart'))
const Appointments = lazy(() => import('./pages/scheduling/Appointments'))
const Queue = lazy(() => import('./pages/scheduling/Queue'))
const QueueDisplay = lazy(() => import('./pages/scheduling/QueueDisplay'))
const Availability = lazy(() => import('./pages/scheduling/Availability'))
const Encounter = lazy(() => import('./pages/clinical/Encounter'))
const LabWorklist = lazy(() => import('./pages/lab/LabWorklist'))
const DispenseQueue = lazy(() => import('./pages/pharmacy/Dispensing').then((m) => ({ default: m.DispenseQueue })))
const DispenseRx = lazy(() => import('./pages/pharmacy/Dispensing').then((m) => ({ default: m.DispenseRx })))
const Inventory = lazy(() => import('./pages/pharmacy/Inventory'))
const Margins = lazy(() => import('./pages/pharmacy/Inventory').then((m) => ({ default: m.Margins })))
const Claims = lazy(() => import('./pages/billing/Invoices').then((m) => ({ default: m.Claims })))
const InvoiceList = lazy(() => import('./pages/billing/Invoices').then((m) => ({ default: m.InvoiceList })))
const NewInvoice = lazy(() => import('./pages/billing/Invoices').then((m) => ({ default: m.NewInvoice })))
const InvoiceDetail = lazy(() => import('./pages/billing/InvoiceDetail'))
const Finance = lazy(() => import('./pages/finance/Finance'))
const PortalHome = lazy(() => import('./pages/portal/PortalHome'))
const Reports = lazy(() => import('./pages/reports/Reports'))
const Compliance = lazy(() => import('./pages/admin/Compliance'))
const Messages = lazy(() => import('./pages/messages/Messages'))
const PortalRegister = lazy(() => import('./pages/portal/PortalRegister'))

function RequireAuth({ children, perms }: { children: ReactNode; perms?: string[] }) {
  const { user, status } = useAppSelector((s) => s.auth)
  if (status !== 'ready') return <div className="grid h-full place-items-center text-slate-500">Loading…</div>
  if (!user) return <Navigate to="/login" replace />
  if (perms && !perms.some((p) => user.permissions.includes(p))) return <div className="p-8 text-center"><h1 className="text-lg font-semibold">Access denied</h1><p className="text-slate-600">Your role does not include this area.</p></div>
  return <>{children}</>
}

function PublicOnly({ children }: { children: ReactNode }) {
  const { user, status } = useAppSelector((s) => s.auth)
  if (status === 'ready' && user) return <Navigate to={user.role === 'patient' ? '/portal' : '/dashboard'} replace />
  return <>{children}</>
}

function HomeRedirect() {
  const user = useAppSelector((s) => s.auth.user)
  return <Navigate to={user?.role === 'patient' ? '/portal' : '/dashboard'} replace />
}

setUnauthorizedHandler((reason) => store.dispatch(sessionEnded(reason)))

export default function App() {
  const dispatch = useAppDispatch()
  useEffect(() => { dispatch(fetchMe()) }, [dispatch])
  return <BrowserRouter>
    <Suspense fallback={<div className="p-6 text-sm text-slate-500" role="status">Loading…</div>}>
    <Routes>
      <Route path="/login" element={<PublicOnly><Login /></PublicOnly>} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/register" element={<PublicOnly><PortalRegister /></PublicOnly>} />
      <Route path="/queue-display" element={<RequireAuth perms={['appointments.manage', 'patients.view_clinical']}><QueueDisplay /></RequireAuth>} />
      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/account" element={<Account />} />
        <Route path="/portal" element={<RequireAuth perms={['portal.self']}><PortalHome /></RequireAuth>} />
        <Route path="/patients" element={<RequireAuth perms={['patients.view']}><PatientList /></RequireAuth>} />
        <Route path="/patients/new" element={<RequireAuth perms={['patients.register']}><RegisterPatient /></RequireAuth>} />
        <Route path="/patients/:id" element={<RequireAuth perms={['patients.view']}><PatientChart /></RequireAuth>} />
        <Route path="/appointments" element={<RequireAuth perms={['appointments.manage', 'patients.view_clinical']}><Appointments /></RequireAuth>} />
        <Route path="/queue" element={<RequireAuth perms={['appointments.manage', 'patients.view_clinical']}><Queue /></RequireAuth>} />
        <Route path="/visits/:id" element={<RequireAuth perms={['patients.view_clinical', 'portal.self']}><Encounter /></RequireAuth>} />
        <Route path="/lab" element={<RequireAuth perms={['lab.result']}><LabWorklist /></RequireAuth>} />
        <Route path="/pharmacy" element={<RequireAuth perms={['pharmacy.dispense']}><DispenseQueue /></RequireAuth>} />
        <Route path="/pharmacy/rx/:id" element={<RequireAuth perms={['pharmacy.dispense']}><DispenseRx /></RequireAuth>} />
        <Route path="/pharmacy/inventory" element={<RequireAuth perms={['pharmacy.inventory', 'pharmacy.dispense']}><Inventory /></RequireAuth>} />
        <Route path="/pharmacy/margins" element={<RequireAuth perms={['pharmacy.inventory', 'finance.view']}><Margins /></RequireAuth>} />
        <Route path="/billing" element={<RequireAuth perms={['billing.manage', 'finance.view']}><InvoiceList /></RequireAuth>} />
        <Route path="/billing/new" element={<RequireAuth perms={['billing.manage']}><NewInvoice /></RequireAuth>} />
        <Route path="/billing/claims" element={<RequireAuth perms={['billing.manage', 'finance.view']}><Claims /></RequireAuth>} />
        <Route path="/billing/invoices/:id" element={<RequireAuth perms={['billing.manage', 'finance.view', 'portal.self']}><InvoiceDetail /></RequireAuth>} />
        <Route path="/finance" element={<RequireAuth perms={['finance.view']}><Finance /></RequireAuth>} />
        <Route path="/reports" element={<RequireAuth perms={['reports.view', 'finance.view']}><Reports /></RequireAuth>} />
        <Route path="/messages" element={<RequireAuth perms={['messages.send']}><Messages /></RequireAuth>} />
        <Route path="/admin/compliance" element={<RequireAuth perms={['audit.view', 'compliance.manage', 'settings.manage']}><Compliance /></RequireAuth>} />
        <Route path="/availability" element={<RequireAuth perms={['availability.manage']}><Availability /></RequireAuth>} />
        <Route path="/admin/users" element={<RequireAuth perms={['users.manage']}><Users /></RequireAuth>} />
        <Route path="/admin/roles" element={<RequireAuth perms={['users.manage', 'roles.manage']}><Roles /></RequireAuth>} />
        <Route path="/admin/departments" element={<RequireAuth perms={['departments.manage']}><Departments /></RequireAuth>} />
        <Route path="/admin/settings" element={<RequireAuth perms={['settings.manage']}><Settings /></RequireAuth>} />
        <Route path="/admin/audit" element={<RequireAuth perms={['audit.view']}><AuditLogs /></RequireAuth>} />
        {['/admin', '/doctor', '/nurse', '/reception'].map((p) => <Route key={p} path={p} element={<Navigate to="/dashboard" replace />} />)}
      </Route>
      <Route path="*" element={<HomeRedirect />} />
    </Routes>
    </Suspense>
  </BrowserRouter>
}
