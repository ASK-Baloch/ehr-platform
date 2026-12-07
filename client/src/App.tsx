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
import PatientList from './pages/patients/PatientList'
import RegisterPatient from './pages/patients/RegisterPatient'
import PatientChart from './pages/patients/PatientChart'
import Appointments from './pages/scheduling/Appointments'
import Queue from './pages/scheduling/Queue'
import QueueDisplay from './pages/scheduling/QueueDisplay'
import Availability from './pages/scheduling/Availability'
import Encounter from './pages/clinical/Encounter'
import LabWorklist from './pages/lab/LabWorklist'
import { DispenseQueue, DispenseRx } from './pages/pharmacy/Dispensing'
import Inventory, { Margins } from './pages/pharmacy/Inventory'
import { Claims, InvoiceList, NewInvoice } from './pages/billing/Invoices'
import InvoiceDetail from './pages/billing/InvoiceDetail'
import Finance from './pages/finance/Finance'
import PortalHome from './pages/portal/PortalHome'
import Reports from './pages/reports/Reports'
import Compliance from './pages/admin/Compliance'
import Messages from './pages/messages/Messages'
import PortalRegister from './pages/portal/PortalRegister'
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
  </BrowserRouter>
}
