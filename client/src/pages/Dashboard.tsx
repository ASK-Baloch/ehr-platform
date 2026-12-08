import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAppSelector, useCan } from '../store'
import { BedDouble, Building2, CalendarDays, DollarSign, ShieldAlert, TriangleAlert, Users } from 'lucide-react'
import { Badge, Card, Kpi, PageHeader, Table, fmtDateTime } from '../components/ui'
import ClinicalDashboard from './clinical/ClinicalDashboard'
import { LabDashboard, PharmacyDashboard } from './OpsDashboard'
import { usd } from './billing/billing-lib'
import { facilityToday } from '../lib/facilityTime'

/** F-002: one dashboard route that renders the workspace for the signed-in role. */

/** Today at a glance for hospital and super admins (spec 2.5.1 role dashboards). */
function AdminToday() {
  const can = useCan()
  const [ops, setOps] = useState<any>(null); const [alerts, setAlerts] = useState<number | null>(null)
  useEffect(() => {
    const d = facilityToday()
    if (can('reports.view')) api.get('/reports/operations', { params: { from: d, to: d } }).then((r) => setOps(r.data)).catch(() => {})
    if (can('audit.view')) api.get('/compliance/alerts', { params: { pageSize: 1 } }).then((r) => setAlerts(r.data.total)).catch(() => {})
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!ops && alerts == null) return null
  const beds = (ops?.beds ?? []).reduce((a: any, b: any) => ({ beds: a.beds + b.beds, occupied: a.occupied + b.occupied }), { beds: 0, occupied: 0 })
  return <section aria-label="Today">
    <h2 className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-ink-muted">Today</h2>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {ops && <Kpi label="Appointments" icon={CalendarDays} value={ops.appointments.total} to="/appointments"
        sub={`${ops.appointments.completed} completed · ${ops.appointments.walk_ins} walk-ins · ${ops.appointments.no_show} no-shows`} />}
      {ops && <Kpi label="Beds occupied" icon={BedDouble} value={beds.beds ? `${beds.occupied}/${beds.beds}` : '—'} to="/reports?tab=operations"
        sub={beds.beds ? `${Math.round((100 * beds.occupied) / beds.beds)}% occupancy` : 'No wards set up'} />}
      {ops?.finance && <Kpi label="Collected" icon={DollarSign} tone="ok" value={<span className="text-ok">{usd(ops.finance.collected)}</span>} sub={`${usd(ops.finance.billed)} billed`} to="/finance" />}
      {ops && <Kpi label="Low-stock medicines" icon={TriangleAlert} tone="warn" highlight={ops.pharmacy.low_stock_items > 0} value={ops.pharmacy.low_stock_items}
        sub={`${ops.pharmacy.dispenses} dispenses today`} to="/pharmacy/inventory" />}
      {alerts != null && <Kpi label="Open security alerts" icon={ShieldAlert} tone="alert" highlight={alerts > 0} value={alerts} to="/admin/compliance?tab=alerts" />}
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
        <Kpi label="Staff accounts" icon={Users} value={stats.users} to="/admin/users" linkText="Manage users" />
        <Kpi label="Departments" icon={Building2} value={stats.depts} to="/admin/departments" linkText="Manage departments" />
        <Kpi label="Recent failed actions" icon={ShieldAlert} tone="alert" highlight={stats.failures.length > 0} value={stats.failures.length} to="/admin/audit" linkText="Open audit log" />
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
