import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useAppSelector } from '../../store'
import { Alert, Badge, Button, Card, PageHeader, Table, fmtDate, fmtDateTime } from '../../components/ui'
import BookingModal from '../../components/BookingModal'
import { CardTokenField, InvoiceStatus, usd } from '../billing/billing-lib'
import { Input, Modal } from '../../components/ui'
import ConsentPanel from '../../components/ConsentPanel'

/** Patient portal (1.5.1 Patient Portal Self-Service): own details, appointments, and record download. */
export default function PortalHome() {
  const user = useAppSelector((s) => s.auth.user)!
  const [me, setMe] = useState<any>(null); const [health, setHealth] = useState<any>(null); const [labs, setLabs] = useState<any[]>([]); const [bills, setBills] = useState<any[]>([]); const [payBill, setPayBill] = useState<any | null>(null); const [appts, setAppts] = useState<any[]>([])
  const [booking, setBooking] = useState(false); const [resched, setResched] = useState<any | null>(null)
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const load = useCallback(async () => {
    const a = await api.get('/scheduling/appointments', { params: { upcoming: 1 } }); setAppts(a.data.filter((x: any) => x.status === 'scheduled'))
    const pid = a.data[0]?.Patient?.patient_id
    const pr = await api.get('/portal/me').catch(() => null); if (pr) setMe(pr.data); else if (pid) setMe((await api.get(`/patients/${pid}`)).data)
  }, [])
  useEffect(() => { load() }, [load])
  const loadBills = () => api.get('/billing/invoices').then((r) => setBills(r.data)).catch(() => {})
  useEffect(() => { loadBills() }, [])
  useEffect(() => { if (me?.patient_id) { api.get(`/clinical/patients/${me.patient_id}/summary`).then((r) => setHealth(r.data)).catch(() => {}); api.get(`/lab/patients/${me.patient_id}/results`).then((r) => setLabs(r.data.orders)).catch(() => {}) } }, [me?.patient_id])
  const cancel = async (a: any) => { if (!window.confirm('Cancel this appointment?')) return
    try { await api.post(`/scheduling/appointments/${a.appointment_id}/cancel`, {}); setMsg({ tone: 'green', text: 'Appointment cancelled.' }); load() } catch (e) { setMsg({ tone: 'red', text: errorMessage(e) }) } }
  return <div className="max-w-4xl space-y-4">
    <PageHeader title={`Hello, ${user.full_name.split(' ')[0]}`} subtitle={me ? `MRN ${me.mrn}` : ''} actions={<Button onClick={() => setBooking(true)}>Book an appointment</Button>} />
    <Alert tone={msg?.tone}>{msg?.text}</Alert>
    <Card title="Upcoming appointments">
      <Table rows={appts} rowKey={(a) => a.appointment_id} empty="You have no upcoming appointments" columns={[
        { key: 'w', header: 'When', render: (a) => fmtDateTime(a.appointment_at) }, { key: 'd', header: 'Doctor', render: (a) => `${a.doctor.full_name}${a.doctor.specialty ? ' · ' + a.doctor.specialty : ''}` },
        { key: 's', header: '', render: () => <Badge tone="blue">confirmed</Badge> },
        { key: 'x', header: '', render: (a) => <div className="flex gap-1"><Button size="sm" variant="secondary" onClick={() => setResched(a)}>Reschedule</Button><Button size="sm" variant="ghost" onClick={() => cancel(a)}>Cancel</Button></div> }]} />
    </Card>
    {me && <Card title="My information" actions={<div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => openBlob(`/patients/${me.patient_id}/export.pdf`, `my-record-${me.mrn}.pdf`)}>Download my record (PDF)</Button>
      <Button size="sm" variant="secondary" onClick={() => openBlob(`/compliance/fhir/patients/${me.patient_id}`, `my-record-${me.mrn}-fhir.json`)}>Download for another provider (FHIR)</Button></div>}>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-1 text-sm">
        <dt className="text-slate-500">Date of birth</dt><dd>{fmtDate(me.date_of_birth)}</dd><dt className="text-slate-500">Phone</dt><dd>{me.phone ?? '—'}</dd>
        <dt className="text-slate-500">Allergies</dt><dd>{me.PatientAllergies?.length ? me.PatientAllergies.map((a: any) => a.allergen).join(', ') : 'None recorded'}</dd>
        <dt className="text-slate-500">Insurance</dt><dd>{me.PatientInsurances?.map((i: any) => i.provider_name).join(', ') || 'None on file'}</dd>
      </dl>
      <p className="mt-3 text-xs text-slate-500">Something wrong? Please tell the front desk at your next visit.</p>
    </Card>}
    {me && <details className="rounded-lg border bg-surface p-4"><summary className="cursor-pointer font-medium">Privacy choices and who viewed my record</summary>
      <div className="mt-3 space-y-4"><ConsentPanel patientId={me.patient_id} canEdit self /><AccessHistory patientId={me.patient_id} /></div></details>}
    <Card title="My bills">
      <Table rows={bills} rowKey={(b: any) => b.invoice_id} empty="No bills" columns={[
        { key: 'n', header: 'Invoice #', render: (b: any) => <span className="font-mono">{b.invoice_number}</span> }, { key: 'd', header: 'Date', render: (b: any) => fmtDate(b.issued_at) },
        { key: 't', header: 'Total', render: (b: any) => usd(b.total) }, { key: 'bal', header: 'Balance', render: (b: any) => <b>{usd(b.balance)}</b> }, { key: 's', header: 'Status', render: (b: any) => <InvoiceStatus inv={b} /> },
        { key: 'x', header: '', render: (b: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => openBlob(`/billing/invoices/${b.invoice_id}/pdf`)}>View</Button>
          {b.balance > 0 && <Button size="sm" onClick={() => setPayBill({ inv: b, amount: String(b.balance), card_token: '', error: null })}>Pay online</Button>}</div> }]} />
    </Card>
    <Modal open={!!payBill} title={`Pay ${payBill?.inv.invoice_number ?? ''}`} onClose={() => setPayBill(null)}>
      {payBill && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault()
        try { const r = await api.post(`/billing/invoices/${payBill.inv.invoice_id}/payments`, { amount: Number(payBill.amount), method: 'online', card_token: payBill.card_token }); setPayBill(null); setMsg({ tone: 'green', text: `Payment received. Receipt ${r.data.payment.receipt_number}.` }); loadBills() }
        catch (err) { setPayBill({ ...payBill, error: errorMessage(err) }) } }}>
        <Alert>{payBill.error}</Alert>
        <Input label={`Amount (balance ${usd(payBill.inv.balance)})`} type="number" step="0.01" min={0.01} value={payBill.amount} onChange={(e) => setPayBill({ ...payBill, amount: e.target.value })} />
        <CardTokenField value={payBill.card_token} onChange={(v) => setPayBill({ ...payBill, card_token: v })} />
        <Button type="submit" disabled={!payBill.card_token}>Pay {usd(Number(payBill.amount || 0))}</Button></form>}
    </Modal>
    {health && <div className="grid gap-4 sm:grid-cols-2">
      <Card title="My health conditions">{health.problems.filter((x: any) => x.status === 'active').length === 0 ? <p className="text-sm text-slate-500">None recorded</p>
        : <ul className="text-sm">{health.problems.filter((x: any) => x.status === 'active').map((x: any) => <li key={x.problem_id}>{x.description}</li>)}</ul>}</Card>
      <Card title="My medications">{health.medications.filter((x: any) => x.status === 'active').length === 0 ? <p className="text-sm text-slate-500">None recorded</p>
        : <ul className="text-sm">{health.medications.filter((x: any) => x.status === 'active').map((x: any) => <li key={x.patient_medication_id}><b>{x.name}</b> {[x.dosage, x.frequency].filter(Boolean).join(', ')}</li>)}</ul>}</Card>
      <Card title="My immunizations">{health.immunizations.length === 0 ? <p className="text-sm text-slate-500">None recorded</p>
        : <ul className="text-sm">{health.immunizations.map((x: any) => <li key={x.immunization_id}>{x.vaccine_name} · {fmtDate(x.administered_at)}</li>)}</ul>}</Card>
      <Card title="My lab results">{labs.length === 0 ? <p className="text-sm text-slate-500">No results yet</p>
        : <ul className="text-sm">{labs.slice(0, 10).map((o: any) => <li key={o.lab_order_id}>{fmtDate(o.LabResult?.completed_at ?? o.ordered_at)} · <b>{o.LabTest.test_name}</b>: {o.LabResult?.result_value ?? ''}{o.LabResult?.result_value && o.LabTest.unit ? ` ${o.LabTest.unit}` : ''}
          {o.LabResult?.is_abnormal && <Badge tone={o.LabResult.is_critical ? 'red' : 'amber'}>{o.LabResult.is_critical ? 'critical' : 'outside range'}</Badge>}
          {o.LabResult?.report_file_url && <button className="ms-1 text-brand-700 underline" onClick={() => openBlob(`/lab/orders/${o.lab_order_id}/report`)}>report</button>}</li>)}</ul>}</Card>
      <Card title="My visits">{health.visits.length === 0 ? <p className="text-sm text-slate-500">No visits yet</p>
        : <ul className="text-sm">{health.visits.slice(0, 8).map((v: any) => <li key={v.visit_id}><Link className="text-brand-700 hover:underline" to={`/visits/${v.visit_id}`}>{fmtDate(v.created_at)} · {v.doctor?.full_name ?? v.visit_type}</Link>{v.chief_complaint ? ` — ${v.chief_complaint}` : ''}</li>)}</ul>}</Card>
    </div>}
    <BookingModal open={booking} onClose={() => setBooking(false)} onDone={() => { setMsg({ tone: 'green', text: 'Appointment booked. You will get a reminder before your visit.' }); load() }} selfService />
    <BookingModal open={!!resched} onClose={() => setResched(null)} onDone={() => { setMsg({ tone: 'green', text: 'Appointment moved.' }); load() }} reschedule={resched} />
  </div>
}

function AccessHistory({ patientId }: { patientId: number }) {
  const [rows, setRows] = useState<any[] | null>(null)
  useEffect(() => { api.get(`/compliance/patients/${patientId}/access-report`).then((r) => setRows(r.data.rows)).catch(() => setRows([])) }, [patientId])
  return <Card title="Who viewed or changed my record (last 12 months)">
    <Table rows={(rows ?? []).slice(0, 50)} rowKey={(r: any) => r.when + r.action} empty={rows ? 'No access recorded' : 'Loading…'} columns={[
      { key: 'when', header: 'When', render: (r: any) => fmtDateTime(r.when) }, { key: 'user', header: 'Who' }, { key: 'role', header: 'Role' },
      { key: 'action', header: 'What', render: (r: any) => r.action.toLowerCase().replace(/_/g, ' ') }]} />
  </Card>
}
