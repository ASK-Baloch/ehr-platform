import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useCan } from '../../store'
import { CircleCheck, Clock, Receipt } from 'lucide-react'
import { Button, Card, Kpi, Table, fmtDate } from '../../components/ui'
import { InvoiceStatus, usd } from './billing-lib'

/** F-069 patient billing history on the chart. */
export function BillingTab({ patientId }: { patientId: number }) {
  const can = useCan(); const navigate = useNavigate()
  const [h, setH] = useState<any>(null)
  useEffect(() => { api.get(`/billing/patients/${patientId}/history`).then((r) => setH(r.data)) }, [patientId])
  if (!h) return <p className="text-ink-muted">Loading…</p>
  return <div className="space-y-4">
    <div className="grid gap-4 sm:grid-cols-3">
      <Kpi compact label="Total billed" icon={Receipt} value={usd(h.totals.billed)} />
      <Kpi compact label="Total paid" icon={CircleCheck} tone="ok" value={<span className="text-ok">{usd(h.totals.paid)}</span>} />
      <Kpi compact label="Balance owed" icon={Clock} tone="warn" highlight={h.totals.balance > 0} value={usd(h.totals.balance)} />
    </div>
    <Card title="Invoices" actions={can('billing.manage') && <Link to={`/billing/new?patient=${patientId}`}><Button size="sm">New invoice</Button></Link>}>
      <Table rows={h.invoices} rowKey={(r: any) => r.invoice_id} empty="No invoices yet" onRowClick={(r: any) => navigate(`/billing/invoices/${r.invoice_id}`)} columns={[
        { key: 'n', header: 'Invoice #', render: (r: any) => <span className="font-mono">{r.invoice_number}</span> }, { key: 'd', header: 'Date', render: (r: any) => fmtDate(r.issued_at) },
        { key: 't', header: 'Total', render: (r: any) => usd(r.total) }, { key: 'p', header: 'Paid', render: (r: any) => usd(r.net_paid) }, { key: 'b', header: 'Balance', render: (r: any) => usd(r.balance) },
        { key: 'c', header: 'Claims', render: (r: any) => (r.InsuranceClaims ?? []).map((c: any) => c.status).join(', ') }, { key: 's', header: 'Status', render: (r: any) => <InvoiceStatus inv={r} /> }]} />
    </Card>
  </div>
}
