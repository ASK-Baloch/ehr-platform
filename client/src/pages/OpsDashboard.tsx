import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Badge, Card, Table, fmtDate, fmtDateTime } from '../components/ui'

/** F-002 workspaces for pharmacists (queue, low stock, expiry) and lab technicians (pending, STAT, critical). */
export function PharmacyDashboard() {
  const [queue, setQueue] = useState<any[]>([]); const [alerts, setAlerts] = useState<any>(null)
  useEffect(() => { api.get('/pharmacy/prescriptions').then((r) => setQueue(r.data)); api.get('/pharmacy/alerts').then((r) => setAlerts(r.data)) }, [])
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-3">
      <Card><div className="text-sm text-slate-500">Prescriptions to dispense</div><div className="text-3xl font-semibold">{queue.length}</div><Link className="text-sm text-brand-600" to="/pharmacy">Open queue →</Link></Card>
      <Card><div className="text-sm text-slate-500">Low-stock medicines</div><div className="text-3xl font-semibold">{alerts?.low_stock.length ?? '…'}</div><Link className="text-sm text-brand-600" to="/pharmacy/inventory">Inventory →</Link></Card>
      <Card><div className="text-sm text-slate-500">Expiring within {alerts?.warn_days ?? 90} days / expired</div><div className="text-3xl font-semibold">{alerts ? `${alerts.expiring.length} / ${alerts.expired.length}` : '…'}</div></Card>
    </div>
    {alerts && (alerts.low_stock.length > 0 || alerts.expiring.length > 0) && <Card title="Stock alerts">
      <Table rows={[...alerts.low_stock.map((r: any) => ({ ...r, kind: 'low' })), ...alerts.expiring.map((r: any) => ({ ...r, kind: 'exp' }))]} rowKey={(r: any) => `${r.kind}${r.medicine_id}`} columns={[
        { key: 'k', header: 'Alert', render: (r: any) => r.kind === 'low' ? <Badge tone="amber">low stock</Badge> : <Badge tone="amber">expiring</Badge> },
        { key: 'n', header: 'Medicine', render: (r: any) => r.name }, { key: 'u', header: 'Usable', render: (r: any) => r.stock.usable },
        { key: 'r', header: 'Reorder at', render: (r: any) => r.stock.reorder_level }, { key: 'e', header: 'Next expiry', render: (r: any) => fmtDate(r.stock.next_expiry) }]} />
    </Card>}
  </div>
}

export function LabDashboard() {
  const [pending, setPending] = useState<any[]>([]); const [done, setDone] = useState<any[]>([])
  useEffect(() => { api.get('/lab/orders').then((r) => setPending(r.data)); api.get('/lab/orders', { params: { status: 'completed' } }).then((r) => setDone(r.data)) }, [])
  const today = new Date().toDateString()
  const critical = done.filter((o) => o.LabResult?.is_critical && new Date(o.LabResult.completed_at).toDateString() === today)
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-3">
      <Card><div className="text-sm text-slate-500">Pending orders</div><div className="text-3xl font-semibold">{pending.length}</div><Link className="text-sm text-brand-600" to="/lab">Work list →</Link></Card>
      <Card><div className="text-sm text-slate-500">STAT pending</div><div className="text-3xl font-semibold text-red-700">{pending.filter((o) => o.priority === 'stat').length}</div></Card>
      <Card><div className="text-sm text-slate-500">Critical results today</div><div className="text-3xl font-semibold">{critical.length}</div></Card>
    </div>
    <Card title="Oldest pending">
      <Table rows={pending.slice(0, 10)} rowKey={(o: any) => o.lab_order_id} empty="All caught up" columns={[
        { key: 'p', header: 'Priority', render: (o: any) => <Badge tone={o.priority === 'stat' ? 'red' : o.priority === 'urgent' ? 'amber' : 'slate'}>{o.priority}</Badge> },
        { key: 'n', header: 'Patient', render: (o: any) => o.Visit.MedicalRecord.Patient.full_name }, { key: 't', header: 'Test', render: (o: any) => o.LabTest.test_name },
        { key: 'd', header: 'Ordered', render: (o: any) => fmtDateTime(o.ordered_at) }]} />
    </Card>
  </div>
}
