import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { Alert, Button, Card, Input, PageHeader, Select, Table, fmtDate } from '../../components/ui'
import PatientPicker, { type PatientLite } from '../../components/PatientPicker'
import { CLAIM_TONE, InvoiceStatus, calcLines, usd, taxLabel } from './billing-lib'
import { Badge } from '../../components/ui'

/** Invoice list with open/overdue filters (F-069, F-072). */
export function InvoiceList() {
  const [status, setStatus] = useState('open'); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[]>([]); const navigate = useNavigate()
  useEffect(() => { const t = setTimeout(() => api.get('/billing/invoices', { params: { status, q: q || undefined } }).then((r) => setRows(r.data)), 200); return () => clearTimeout(t) }, [status, q])
  const due = rows.reduce((s, r) => s + (['issued', 'partially_paid'].includes(r.status) ? r.balance : 0), 0)
  return <div className="space-y-4">
    <PageHeader title="Billing" subtitle={`Outstanding on this list: ${usd(due)}`} actions={<><Link to="/billing/claims"><Button variant="secondary">Insurance claims</Button></Link><Link to="/billing/new"><Button>New invoice</Button></Link></>} />
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-72"><Input label="Search patient, MRN or invoice #" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Unpaid</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="draft">Drafts</option><option value="void">Void</option><option value="all">All</option></Select>
    </div>
    <Table rows={rows} rowKey={(r: any) => r.invoice_id} empty="No invoices" onRowClick={(r: any) => navigate(`/billing/invoices/${r.invoice_id}`)} columns={[
      { key: 'n', header: 'Invoice #', render: (r: any) => <span className="font-mono">{r.invoice_number}</span> },
      { key: 'p', header: 'Patient', render: (r: any) => <>{r.Patient.full_name} <span className="font-mono text-xs text-slate-500">{r.Patient.mrn}</span></> },
      { key: 'd', header: 'Date', render: (r: any) => fmtDate(r.issued_at) }, { key: 'due', header: 'Due', render: (r: any) => fmtDate(r.due_date) },
      { key: 't', header: 'Total', render: (r: any) => usd(r.total) }, { key: 'b', header: 'Balance', render: (r: any) => <b>{usd(r.balance)}</b> },
      { key: 's', header: 'Status', render: (r: any) => <InvoiceStatus inv={r} /> }]} />
  </div>
}

/** UC-17 invoice builder: billable items from visits, fee schedule services, custom lines, live totals. */
export function NewInvoice() {
  const [params] = useSearchParams(); const navigate = useNavigate()
  const [patient, setPatient] = useState<PatientLite | null>(null)
  const [billable, setBillable] = useState<any[]>([]); const [services, setServices] = useState<any[]>([]); const [taxDefault, setTaxDefault] = useState(0)
  const [lines, setLines] = useState<any[]>([]); const [invDisc, setInvDisc] = useState('0'); const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { api.get('/billing/services').then((r) => { setServices(r.data.services); setTaxDefault(r.data.default_tax_percent) }) }, [])
  useEffect(() => { const pid = params.get('patient'); if (pid) api.get(`/patients/${pid}`).then((r) => setPatient(r.data)) }, [params])
  useEffect(() => {
    setLines([]); setBillable([])
    if (patient) api.get('/billing/billable', { params: { patientId: patient.patient_id, visitId: params.get('visit') || undefined } }).then((r) => { setBillable(r.data); setLines(r.data.map((x: any) => ({ ...x }))) })
  }, [patient, params])
  const totals = useMemo(() => calcLines(lines, Number(invDisc || 0)), [lines, invDisc])
  const upd = (i: number, k: string, v: any) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const visitIds = [...new Set(lines.map((l) => l.visit_id).filter(Boolean))]

  async function submit(issue: boolean) {
    setError(null); setBusy(true)
    try {
      const r = await api.post('/billing/invoices', { patient_id: patient!.patient_id, visit_id: visitIds.length === 1 ? visitIds[0] : null, issue, notes: notes || null, invoice_discount_percent: Number(invDisc || 0),
        items: lines.map((l) => ({ item_type: l.item_type, description: l.description, quantity: Number(l.quantity), unit_price: Number(l.unit_price), discount_percent: Number(l.discount_percent || 0), tax_percent: Number(l.tax_percent || 0),
          cpt_code: l.cpt_code || null, medicine_id: l.medicine_id ?? null, source_type: l.source_type ?? null, source_id: l.source_id ?? null })) })
      navigate(`/billing/invoices/${r.data.invoice_id}`)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return <div className="space-y-4">
    <PageHeader title="New invoice" />
    <Alert>{error}</Alert>
    <Card><PatientPicker value={patient} onChange={setPatient} /></Card>
    {patient && <Card title="Items" actions={<>
      <select aria-label="Add service" className="rounded-md border px-2 py-1 text-sm" value="" onChange={(e) => { const f = services.find((s) => s.code === e.target.value); if (f) setLines([...lines, { item_type: f.item_type, description: f.description, quantity: 1, unit_price: f.price, cpt_code: f.cpt ?? '', tax_percent: 0, discount_percent: 0 }]) }}>
        <option value="">+ Add service…</option>{services.map((s) => <option key={s.code} value={s.code}>{s.cpt ? `${s.cpt} ` : ''}{s.description} · {usd(s.price)}</option>)}</select>
      <Button size="sm" variant="secondary" onClick={() => setLines([...lines, { item_type: 'other', description: '', quantity: 1, unit_price: 0, tax_percent: taxDefault, discount_percent: 0, cpt_code: '' }])}>Custom line</Button></>}>
      {billable.length > 0 && <p className="mb-2 text-sm text-slate-600">{billable.length} unbilled item(s) from this patient's visits were added. Remove anything that should not be billed.</p>}
      {lines.length === 0 ? <p className="text-sm text-slate-500">No items yet.</p> : <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table"><table className="w-full text-sm">
        <thead><tr className="text-start text-xs uppercase text-slate-500"><th className="py-1">Description</th><th>CPT</th><th className="w-16">Qty</th><th className="w-24">Price</th><th className="w-20">Disc %</th><th className="w-20">Tax %</th><th className="text-end">Amount</th><th></th></tr></thead>
        <tbody>{lines.map((l, i) => { const t = calcLines([l], Number(invDisc || 0)); return <tr key={i} className="border-t align-top">
          <td className="py-1 pe-2"><input aria-label="Description" className="w-full rounded border px-2 py-1" value={l.description} onChange={(e) => upd(i, 'description', e.target.value)} /></td>
          <td className="pe-2"><input aria-label="CPT" className="w-20 rounded border px-2 py-1 font-mono" value={l.cpt_code ?? ''} onChange={(e) => upd(i, 'cpt_code', e.target.value)} /></td>
          <td className="pe-2"><input aria-label="Quantity" type="number" min={1} className="w-16 rounded border px-2 py-1" value={l.quantity} onChange={(e) => upd(i, 'quantity', e.target.value)} /></td>
          <td className="pe-2"><input aria-label="Price" type="number" step="0.01" min={0} className="w-24 rounded border px-2 py-1" value={l.unit_price} onChange={(e) => upd(i, 'unit_price', e.target.value)} /></td>
          <td className="pe-2"><input aria-label="Discount percent" type="number" min={0} max={100} className="w-20 rounded border px-2 py-1" value={l.discount_percent ?? 0} onChange={(e) => upd(i, 'discount_percent', e.target.value)} /></td>
          <td className="pe-2"><input aria-label="Tax percent" type="number" step="0.01" min={0} className="w-20 rounded border px-2 py-1" value={l.tax_percent ?? 0} onChange={(e) => upd(i, 'tax_percent', e.target.value)} /></td>
          <td className="text-end">{usd(t.total)}</td>
          <td><Button size="sm" variant="ghost" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</Button></td></tr> })}</tbody></table></div>}
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="space-y-3"><Input label="Invoice discount % (all lines)" type="number" min={0} max={100} value={invDisc} onChange={(e) => setInvDisc(e.target.value)} />
          <Input label="Notes (printed on the invoice)" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <dl className="grid grid-cols-2 gap-1 self-end text-sm"><dt>Subtotal</dt><dd className="text-end">{usd(totals.subtotal)}</dd><dt>Discounts</dt><dd className="text-end">-{usd(totals.discount)}</dd>
          <dt>{taxLabel()}</dt><dd className="text-end">{usd(totals.tax)}</dd><dt className="font-semibold">Total</dt><dd className="text-end text-lg font-semibold">{usd(totals.total)}</dd></dl>
      </div>
      <div className="mt-4 flex gap-2"><Button disabled={busy || !lines.length} onClick={() => submit(true)}>Generate invoice</Button><Button variant="secondary" disabled={busy || !lines.length} onClick={() => submit(false)}>Save draft</Button></div>
    </Card>}
  </div>
}

/** F-070 claims work queue. */
export function Claims() {
  const [status, setStatus] = useState('open'); const [rows, setRows] = useState<any[]>([]); const navigate = useNavigate()
  useEffect(() => { api.get('/billing/claims', { params: { status } }).then((r) => setRows(r.data)) }, [status])
  return <div className="space-y-4">
    <PageHeader title="Insurance claims" actions={<Select label="Show" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="paid">Paid</option><option value="all">All</option></Select>} />
    <Table rows={rows} rowKey={(c: any) => c.claim_id} empty="No claims" onRowClick={(c: any) => navigate(`/billing/invoices/${c.Invoice.invoice_id}`)} columns={[
      { key: 'n', header: 'Claim #', render: (c: any) => <span className="font-mono">{c.claim_number ?? `(draft ${c.claim_id})`}</span> },
      { key: 'p', header: 'Patient', render: (c: any) => c.Invoice.Patient.full_name }, { key: 'payer', header: 'Payer', render: (c: any) => c.PatientInsurance?.provider_name },
      { key: 'i', header: 'Invoice', render: (c: any) => <span className="font-mono text-xs">{c.Invoice.invoice_number}</span> },
      { key: 'a', header: 'Claimed', render: (c: any) => usd(c.claim_amount) }, { key: 'ap', header: 'Approved', render: (c: any) => c.approved_amount != null ? usd(c.approved_amount) : '—' },
      { key: 's', header: 'Status', render: (c: any) => <Badge tone={CLAIM_TONE[c.status]}>{c.status.replace('_', ' ')}</Badge> },
      { key: 'd', header: 'Submitted', render: (c: any) => fmtDate(c.submitted_at) }]} />
  </div>
}
