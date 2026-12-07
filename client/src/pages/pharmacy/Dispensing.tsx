import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Table, Textarea, fmtDate, fmtDateTime } from '../../components/ui'
import BarcodeInput from '../../components/BarcodeInput'
import { SEV_TONE } from '../clinical/RxEditor'

/** UC-16 pharmacist queue of signed prescriptions. */
export function DispenseQueue() {
  const [status, setStatus] = useState('open'); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[]>([]); const navigate = useNavigate()
  useEffect(() => { const t = setTimeout(() => api.get('/pharmacy/prescriptions', { params: { status, q: q || undefined } }).then((r) => setRows(r.data)), 200); return () => clearTimeout(t) }, [status, q])
  return <div className="space-y-4">
    <PageHeader title="Prescriptions to dispense" />
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-72"><Input label="Search patient, MRN or Rx #" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">To dispense</option><option value="dispensed">Dispensed</option><option value="all">All</option></Select>
    </div>
    <Table rows={rows} rowKey={(r: any) => r.prescription_id} empty="Nothing waiting" onRowClick={(r: any) => navigate(`/pharmacy/rx/${r.prescription_id}`)} columns={[
      { key: 'id', header: 'Rx #', render: (r: any) => <span className="font-mono">{r.prescription_id}</span> },
      { key: 'p', header: 'Patient', render: (r: any) => <><b>{r.Visit.MedicalRecord.Patient.full_name}</b> <span className="font-mono text-xs text-slate-500">{r.Visit.MedicalRecord.Patient.mrn}</span></> },
      { key: 'm', header: 'Medicines', render: (r: any) => r.items.map((i: any) => `${i.Medicine.generic_name} ${i.Medicine.strength ?? ''}`).join(', ') },
      { key: 'd', header: 'Prescriber', render: (r: any) => r.doctor?.full_name }, { key: 't', header: 'Signed', render: (r: any) => fmtDateTime(r.signed_at) },
      { key: 's', header: 'Status', render: (r: any) => <Badge tone={r.status === 'dispensed' ? 'green' : r.status === 'partially_dispensed' ? 'amber' : 'blue'}>{r.status.replace('_', ' ')}</Badge> }]} />
  </div>
}

/** UC-16 dispense screen: items, stock and FEFO batches, interaction warnings, barcode verification, quantities. */
export function DispenseRx() {
  const { id } = useParams()
  const [data, setData] = useState<any>(null); const [qty, setQty] = useState<Record<number, string>>({}); const [batch, setBatch] = useState<Record<number, string>>({})
  const [verified, setVerified] = useState<Record<number, boolean>>({}); const [ack, setAck] = useState(false); const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)
  const load = useCallback(async () => {
    const r = await api.get(`/pharmacy/prescriptions/${id}`); setData(r.data)
    setQty(Object.fromEntries(r.data.items.map((i: any) => [i.prescription_item_id, String(i.remaining ?? (i.dispensed_quantity ? 0 : 1))])))
  }, [id])
  useEffect(() => { load().catch((e) => setError(errorMessage(e))) }, [load])
  if (!data) return error ? <Alert>{error}</Alert> : <p className="text-slate-500">Loading…</p>
  const rx = data.prescription; const p = rx.Visit.MedicalRecord.Patient
  const serious = data.warnings.filter((w: any) => ['critical', 'major'].includes(w.severity))
  const open = ['signed', 'partially_dispensed'].includes(rx.status)

  function scanned(code: string) {
    const it = data.items.find((i: any) => i.Medicine.barcode === code || i.batches.some((b: any) => b.batch_code === code))
    if (!it) { setError(`Barcode ${code} does not match any medicine on this prescription.`); return }
    setError(null); setVerified({ ...verified, [it.prescription_item_id]: true })
    const b = it.batches.find((x: any) => x.batch_code === code); if (b) setBatch({ ...batch, [it.prescription_item_id]: String(b.batch_id) })
  }
  async function dispense() {
    setError(null); setNotice(null)
    const items = data.items.filter((i: any) => Number(qty[i.prescription_item_id]) > 0).map((i: any) => ({ prescription_item_id: i.prescription_item_id, quantity: Number(qty[i.prescription_item_id]), batch_id: batch[i.prescription_item_id] || null }))
    if (!items.length) { setError('Enter a quantity for at least one item.'); return }
    try { const r = await api.post(`/pharmacy/prescriptions/${id}/dispense`, { items, acknowledge_warnings: ack, counseling_notes: notes || null }); setData(r.data); setNotice(r.data.prescription.status === 'dispensed' ? 'Prescription fully dispensed.' : 'Partially dispensed. The rest stays in the queue.'); setVerified({}) }
    catch (e) { setError(errorMessage(e)) }
  }

  return <div className="space-y-4">
    <PageHeader title={`Rx #${rx.prescription_id}`} subtitle={`${p.full_name} · MRN ${p.mrn} · DOB ${fmtDate(p.date_of_birth)}`} actions={<>
      <Button variant="secondary" onClick={() => openBlob(`/clinical/prescriptions/${rx.prescription_id}/pdf`)}>View prescription</Button><Link to="/pharmacy"><Button variant="ghost">Back to queue</Button></Link></>} />
    {p.PatientAllergies.length > 0 && <div role="alert" className="rounded-md border-2 border-red-500 bg-red-50 px-4 py-2 text-sm text-red-900"><b>Allergies:</b> {p.PatientAllergies.map((a: any) => `${a.allergen}${a.is_critical ? ' (critical)' : ''}`).join(', ')}</div>}
    <Alert tone="green">{notice}</Alert><Alert>{error}</Alert>
    <div className="text-sm text-slate-600">Prescriber {rx.doctor?.full_name}{rx.doctor?.npi ? `, NPI ${rx.doctor.npi}` : ''} · signed {fmtDateTime(rx.signed_at)} · <Badge tone={rx.status === 'dispensed' ? 'green' : 'blue'}>{rx.status.replace('_', ' ')}</Badge></div>
    {data.warnings.length > 0 && <Card title="Drug interaction and safety checks">
      <ul className="space-y-1 text-sm">{data.warnings.map((w: any, i: number) => <li key={i} className="flex gap-2"><Badge tone={SEV_TONE[w.severity]}>{w.severity}</Badge>{w.message}</li>)}</ul>
      {rx.override_reason && <p className="mt-2 text-sm text-amber-800">Prescriber override: {rx.override_reason}</p>}
      {serious.length > 0 && open && <label className="mt-3 flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I reviewed these warnings (and contacted the prescriber if needed)</label>}
    </Card>}
    {open && <Card title="Verify with barcode (optional)"><BarcodeInput onScan={scanned} /></Card>}
    <Card title="Items">
      <div className="space-y-4">{data.items.map((it: any) => <div key={it.prescription_item_id} className="rounded-md border p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><b>{it.Medicine.generic_name} {it.Medicine.strength} {it.Medicine.dosage_form}</b>
          {verified[it.prescription_item_id] && <Badge tone="green">✓ barcode verified</Badge>}
          {it.Medicine.is_controlled && <Badge tone="amber">controlled</Badge>}
          <span className="ms-auto text-slate-600">Prescribed {it.quantity ?? '—'} · dispensed {it.dispensed_quantity}{it.remaining != null ? ` · remaining ${it.remaining}` : ''}</span></div>
        <div className="text-slate-600">Sig: {it.dosage}, {it.frequency}{it.duration ? ` for ${it.duration}` : ''}{it.instructions ? `. ${it.instructions}` : ''}</div>
        <div className={`mt-1 ${it.stock.usable === 0 ? 'text-red-700' : it.stock.low_stock ? 'text-amber-700' : 'text-slate-600'}`}>In stock: {it.stock.usable} usable{it.stock.expired ? `, ${it.stock.expired} expired` : ''}{it.stock.low_stock ? ' (low)' : ''}</div>
        {open && (it.remaining == null || it.remaining > 0) && <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <Input label="Quantity to dispense" type="number" min={0} value={qty[it.prescription_item_id] ?? ''} onChange={(e) => setQty({ ...qty, [it.prescription_item_id]: e.target.value })} />
          <div className="sm:col-span-2"><Select label="Batch" value={batch[it.prescription_item_id] ?? ''} onChange={(e) => setBatch({ ...batch, [it.prescription_item_id]: e.target.value })}>
            <option value="">Automatic (first expiring first)</option>
            {it.batches.map((b: any) => <option key={b.batch_id} value={b.batch_id} disabled={b.expired}>{b.batch_code} · {b.quantity} units · exp {fmtDate(b.expiry_date)}{b.expired ? ' (EXPIRED)' : ''}</option>)}</Select></div>
        </div>}
        {it.dispenses?.length > 0 && <ul className="mt-2 text-xs text-slate-500">{it.dispenses.map((d: any) => <li key={d.dispense_id}>{fmtDateTime(d.dispensed_at)} · {d.quantity} from batch {d.InventoryBatch?.batch_code} · {d.pharmacist?.full_name}</li>)}</ul>}
      </div>)}</div>
      {open && <div className="mt-4 space-y-3"><Textarea label="Counseling notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button onClick={dispense} disabled={serious.length > 0 && !ack}>Dispense</Button></div>}
    </Card>
  </div>
}
