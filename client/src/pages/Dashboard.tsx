import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { api } from '../lib/api'
import { useAppSelector, useCan } from '../store'
import { Badge, Card, PageHeader, Table, fmtDateTime } from '../components/ui'

/** F-002: one dashboard route that renders the workspace for the signed-in role. Later phases add each role's live widgets. */
const WORKSPACES: Record<string, { title: string; items: string[] }> = {
  doctor: { title: 'Doctor workspace', items: ["Today's appointments", 'Patient charts', 'SOAP notes', 'Prescriptions', 'Lab orders & results', 'Referrals'] },
  nurse: { title: 'Nursing workspace', items: ['Vital signs', 'Medication administration', 'Care plans', 'Ward census'] },
  receptionist: { title: 'Front desk', items: ['Register patient', 'Appointments', 'Walk-in queue', 'Billing'] },
  pharmacist: { title: 'Pharmacy', items: ['Prescriptions to dispense', 'Inventory', 'Low stock', 'Expiring batches'] },
  lab_technician: { title: 'Laboratory', items: ['Pending orders', 'Enter results', 'Critical values'] },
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

  const ws = WORKSPACES[user.role]
  return <div className="space-y-6">
    <PageHeader title={t('welcome', { name: user.full_name })} subtitle={user.role_name} />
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
    {ws && <Card title={ws.title}>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{ws.items.map((i) => <li key={i} className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-500">{i}<div className="text-xs">Arrives in a later build phase</div></li>)}</ul>
    </Card>}
  </div>
}
