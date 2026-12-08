import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { Activity, CalendarX, FlaskConical, Pill, Siren, TriangleAlert } from 'lucide-react'
import { Badge, Card, Kpi, Table, fmtDate, fmtDateTime } from '../components/ui'
import { facilityDate, facilityToday } from '../lib/facilityTime'

/** F-002 workspaces for pharmacists (queue, low stock, expiry) and lab technicians (pending, STAT, critical). */
export function PharmacyDashboard() {
  const [queue, setQueue] = useState<any[]>([]); const [alerts, setAlerts] = useState<any>(null)
  useEffect(() => { api.get('/pharmacy/prescriptions').then((r) => setQueue(r.data)); api.get('/pharmacy/alerts').then((r) => setAlerts(r.data)) }, [])
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-3">
      <Kpi label="Prescriptions to dispense" icon={Pill} value={queue.length} to="/pharmacy" linkText="Open queue" />
      <Kpi label="Low-stock medicines" icon={TriangleAlert} tone="warn" highlight={(alerts?.low_stock.length ?? 0) > 0} value={alerts?.low_stock.length ?? '…'} to="/pharmacy/inventory" linkText="Inventory" />
      <Kpi label={`Expiring within ${alerts?.warn_days ?? 90} days / expired`} icon={CalendarX} tone={alerts?.expired.length ? 'alert' : 'warn'}
        highlight={!!alerts && alerts.expiring.length + alerts.expired.length > 0} value={alerts ? `${alerts.expiring.length} / ${alerts.expired.length}` : '…'} />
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
  const today = facilityToday()
  const critical = done.filter((o) => o.LabResult?.is_critical && facilityDate(o.LabResult.completed_at) === today)
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-3">
      <Kpi label="Pending orders" icon={FlaskConical} value={pending.length} to="/lab" linkText="Work list" />
      <Kpi label="STAT pending" icon={Siren} tone="alert" highlight={pending.some((o) => o.priority === 'stat')} value={pending.filter((o) => o.priority === 'stat').length} />
      <Kpi label="Critical results today" icon={Activity} tone="alert" highlight={critical.length > 0} value={critical.length} />
    </div>
    <Card title="Oldest pending">
      <Table rows={pending.slice(0, 10)} rowKey={(o: any) => o.lab_order_id} empty="All caught up" columns={[
        { key: 'p', header: 'Priority', render: (o: any) => <Badge tone={o.priority === 'stat' ? 'red' : o.priority === 'urgent' ? 'amber' : 'slate'}>{o.priority}</Badge> },
        { key: 'n', header: 'Patient', render: (o: any) => o.Visit.MedicalRecord.Patient.full_name }, { key: 't', header: 'Test', render: (o: any) => o.LabTest.test_name },
        { key: 'd', header: 'Ordered', render: (o: any) => fmtDateTime(o.ordered_at) }]} />
    </Card>
  </div>
}
