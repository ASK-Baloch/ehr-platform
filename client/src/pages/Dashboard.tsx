import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAppSelector, useCan } from '../store'
import { Badge, Card, PageHeader, Table, fmtDateTime } from '../components/ui'
import ClinicalDashboard from './clinical/ClinicalDashboard'
import { LabDashboard, PharmacyDashboard } from './OpsDashboard'
import { usd } from './billing/billing-lib'

/** F-002: one dashboard route that renders the workspace for the signed-in role. */

/** Today at a glance for hospital and super admins (spec 2.5.1 role dashboards). */
function AdminToday() {
  const can = useCan()
  const [ops, setOps] = useState<any>(null); const [alerts, setAlerts] = useState<number | null>(null)
  useEffect(() => {
    const d = new Date().toLocaleDateString('en-CA')
    if (can('reports.view')) api.get('/reports/operations', { params: { from: d, to: d } }).then((r) => setOps(r.data)).catch(() => {})
    if (can('audit.view')) api.get('/compliance/alerts', { params: { pageSize: 1 } }).then((r) => setAlerts(r.data.total)).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!ops && alerts == null) return null
  const beds = (ops?.beds ?? []).reduce((a: any, b: any) => ({ beds: a.beds + b.beds, occupied: a.occupied + b.occupied }), { beds: 0, occupied: 0 })
  const tile = (label: string, value: any, sub: string | null, to: string) => <Card><div className="text-sm text-slate-500">{label}</div>
    <div className="text-3xl font-semibold">{value ?? '—'}</div>{sub && <div className="text-xs text-slate-500">{sub}</div>}<Link className="text-sm text-brand-600" to={to}>Details →</Link></Card>
  return <section aria-label="Today">
    <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Today</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {ops && tile('Appointments', ops.appointments.total, `${ops.appointments.completed} completed · ${ops.appointments.walk_ins} walk-ins · ${ops.appointments.no_show} no-shows`, '/appointments')}
      {ops && tile('Beds occupied', beds.beds ? `${beds.occupied}/${beds.beds}` : '—', beds.beds ? `${Math.round((100 * beds.occupied) / beds.beds)}% occupancy` : 'No wards set up', '/reports?tab=operations')}
      {ops?.finance && tile('Collected', usd(ops.finance.collected), `${usd(ops.finance.billed)} billed`, '/finance')}
      {ops && tile('Low-stock medicines', ops.pharmacy.low_stock_items, `${ops.pharmacy.dispenses} dispenses today`, '/pharmacy/inventory')}
      {alerts != null && tile('Open security alerts', alerts, null, '/admin/compliance?tab=alerts')}
    </div>
  </section>
}

export default function Dashboard() {
  const { t } = useTranslation()
  const user = useAppSelector((s) => s.auth.user)!
  const can = useCan()
  const [stats, setStats] = useState<{ users: number; depts: number; failures: any[] } | null>(null)
  useEffect(() => {
    if (!can('users.manage')) return
    Promise.all([api.get('/admin/users', { params: { pageSize: 1 } }), api.get('/admin/departments'),
      can('audit.view') ? api.get('/admin/audit-logs', { params: { success: 'false', pageSize: 8 } }) : Promise.resolve({ data: { rows: [] } })])
      .then(([u, d, a]) => setStats({ users: u.data.total, depts: d.data.length, failures: a.data.rows }))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return <div className="space-y-6">
    <PageHeader title={t('welcome', { name: user.full_name })} subtitle={user.role_name} />
    {['super_admin', 'hospital_admin'].includes(user.role) && <AdminToday />}
    {stats && <>
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><div className="text-sm text-slate-500">Staff accounts</div><div className="text-3xl font-semibold">{stats.users}</div><Link className="text-sm text-brand-600" to="/admin/users">Manage users →</Link></Card>
        <Card><div className="text-sm text-slate-500">Departments</div><div className="text-3xl font-semibold">{stats.depts}</div><Link className="text-sm text-brand-600" to="/admin/departments">Manage departments →</Link></Card>
        <Card><div className="text-sm text-slate-500">Recent failed actions</div><div className="text-3xl font-semibold">{stats.failures.length}</div><Link className="text-sm text-brand-600" to="/admin/audit">Open audit log →</Link></Card>
      </div>
      {stats.failures.length > 0 && <Card title="Recent failed sign-ins and denied actions">
        <Table rows={stats.failures} rowKey={(r) => r.audit_log_id} columns={[
          { key: 'w', header: 'When', render: (r) => fmtDateTime(r.created_at) }, { key: 'u', header: 'User', render: (r) => r.User?.username ?? 'unknown' },
          { key: 'a', header: 'Action', render: (r) => <span className="font-mono text-xs">{r.action}</span> }, { key: 'ip', header: 'IP', render: (r) => r.ip_address },
          { key: 's', header: '', render: () => <Badge tone="red">failed</Badge> }]} />
      </Card>}
    </>}
    {['doctor', 'nurse', 'receptionist'].includes(user.role) && <ClinicalDashboard role={user.role} />}
    {user.role === 'pharmacist' && <PharmacyDashboard />}
    {user.role === 'lab_technician' && <LabDashboard />}
  </div>
}
