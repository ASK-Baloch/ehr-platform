import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, Select, fmtDate } from '../../components/ui'
import VitalsTrends, { LineChart, SERIES_COLORS } from '../../components/VitalsChart'
import { ResultCell, STATUS_TONE } from '../lab/LabWorklist'
import { openBlob } from '../../lib/download'

/** F-027 complete history on the chart: problems (F-056), medications (F-055), immunizations (F-053), surgeries (F-054), vitals trends / growth (F-058). */
type Kind = 'problems' | 'medications' | 'immunizations' | 'surgeries'
const PK: Record<Kind, string> = { problems: 'problem_id', medications: 'patient_medication_id', immunizations: 'immunization_id', surgeries: 'surgery_id' }
const PERMS: Record<Kind, string[]> = { problems: ['notes.write'], medications: ['notes.write', 'nursing.write', 'prescriptions.write'], immunizations: ['notes.write', 'nursing.write', 'vitals.record'], surgeries: ['notes.write', 'nursing.write'] }
const TITLES: Record<Kind, string> = { problems: 'Problem list (ICD-10-CM)', medications: 'Medications', immunizations: 'Immunizations', surgeries: 'Surgical history' }
const EMPTY: Record<Kind, any> = {
  problems: { icd10_code: '', description: '', status: 'active', onset_date: '', resolved_date: '' },
  medications: { name: '', dosage: '', frequency: '', start_date: '', end_date: '', status: 'active' },
  immunizations: { vaccine_name: '', cvx_code: '', dose_number: '', administered_at: new Date().toISOString().slice(0, 10), lot_number: '', notes: '' },
  surgeries: { procedure_name: '', cpt_code: '', performed_on: '', facility: '', notes: '' },
}
const FIELDS: Record<Kind, string[]> = { problems: Object.keys(EMPTY.problems), medications: Object.keys(EMPTY.medications), immunizations: Object.keys(EMPTY.immunizations), surgeries: Object.keys(EMPTY.surgeries) }

export default function ClinicalTab({ patientId, dob }: { patientId: number; dob: string }) {
  const can = useCan()
  const [sum, setSum] = useState<any>(null); const [vitals, setVitals] = useState<any[]>([])
  const [edit, setEdit] = useState<{ kind: Kind; row: any } | null>(null); const [error, setError] = useState<string | null>(null)
  const [labs, setLabs] = useState<{ orders: any[]; trends: any[] }>({ orders: [], trends: [] }); const [icd, setIcd] = useState<any[]>([]); const [cvx, setCvx] = useState<any[]>([])
  const load = useCallback(async () => {
    const [s, v] = await Promise.all([api.get(`/clinical/patients/${patientId}/summary`), api.get(`/clinical/patients/${patientId}/vitals`)])
    setSum(s.data); setVitals(v.data.rows)
    api.get(`/lab/patients/${patientId}/results`).then((r) => setLabs(r.data)).catch(() => {})
  }, [patientId])
  useEffect(() => { load().catch((e) => setError(errorMessage(e))) }, [load])
  useEffect(() => {
    if (edit?.kind !== 'problems') return
    const q = edit.row.icd10_code || edit.row.description
    if (!q || q.length < 2) { setIcd([]); return }
    const t = setTimeout(() => api.get('/clinical/icd10', { params: { q } }).then((r) => setIcd(r.data)), 200); return () => clearTimeout(t)
  }, [edit?.kind, edit?.row.icd10_code, edit?.row.description])

  if (!sum) return error ? <Alert>{error}</Alert> : <p className="text-slate-500">Loading…</p>
  const pediatric = (Date.now() - new Date(dob + 'T00:00:00').getTime()) / (365.25 * 86_400_000) < 18

  function open(kind: Kind, row?: any) {
    setError(null); setIcd([])
    if (kind === 'immunizations' && !cvx.length) api.get('/clinical/cvx').then((r) => setCvx(r.data))
    setEdit({ kind, row: row ? Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v ?? ''])) : { ...EMPTY[kind] } })
  }
  async function save(e: FormEvent) {
    e.preventDefault(); setError(null)
    const { kind, row } = edit!; const pk = row[PK[kind]]
    const body = Object.fromEntries(FIELDS[kind].map((k) => [k, row[k] === '' ? null : row[k]]))
    try { if (pk) await api.put(`/clinical/patients/${patientId}/${kind}/${pk}`, body); else await api.post(`/clinical/patients/${patientId}/${kind}`, body); setEdit(null); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function remove(kind: Kind, row: any) {
    if (!window.confirm('Remove this entry (entered in error)?')) return
    await api.delete(`/clinical/patients/${patientId}/${kind}/${row[PK[kind]]}`); load()
  }
  const set = (k: string, v: any) => setEdit({ ...edit!, row: { ...edit!.row, [k]: v } })

  const list = (kind: Kind, render: (r: any) => React.ReactNode) => <Card title={TITLES[kind]} actions={can(...PERMS[kind]) && <Button size="sm" variant="secondary" onClick={() => open(kind)}>Add</Button>}>
    {sum[kind].length === 0 ? <p className="text-sm text-slate-500">None recorded</p>
      : <ul className="divide-y text-sm">{sum[kind].map((r: any) => <li key={r[PK[kind]]} className="flex items-start justify-between gap-2 py-2"><div>{render(r)}</div>
        {can(...PERMS[kind]) && <div className="flex shrink-0 gap-1"><Button size="sm" variant="ghost" onClick={() => open(kind, r)}>Edit</Button><Button size="sm" variant="ghost" onClick={() => remove(kind, r)}>Remove</Button></div>}</li>)}</ul>}
  </Card>
  const statusTone = (s: string) => (s === 'active' ? 'green' : 'slate') as 'green' | 'slate'

  return <div className="space-y-4">
    <div className="grid gap-4 lg:grid-cols-2">
      {list('problems', (r) => <><span className="font-mono">{r.icd10_code}</span> {r.description} <Badge tone={statusTone(r.status)}>{r.status}</Badge>
        <div className="text-slate-500">{r.onset_date ? `Onset ${fmtDate(r.onset_date)}` : ''}{r.resolved_date ? ` · resolved ${fmtDate(r.resolved_date)}` : ''}</div></>)}
      {list('medications', (r) => <><b>{r.name}</b> {[r.dosage, r.frequency].filter(Boolean).join(', ')} <Badge tone={statusTone(r.status)}>{r.status}</Badge>
        <div className="text-slate-500">{r.start_date ? `Since ${fmtDate(r.start_date)}` : ''}{r.end_date ? ` · until ${fmtDate(r.end_date)}` : ''}{r.source_prescription_item_id ? ' · from e-prescription' : ''}</div></>)}
      {list('immunizations', (r) => <><b>{r.vaccine_name}</b>{r.dose_number ? ` dose ${r.dose_number}` : ''} · {fmtDate(r.administered_at)}<div className="text-slate-500">{r.cvx_code ? `CVX ${r.cvx_code}` : ''}{r.lot_number ? ` · lot ${r.lot_number}` : ''}</div></>)}
      {list('surgeries', (r) => <><b>{r.procedure_name}</b>{r.performed_on ? ` · ${fmtDate(r.performed_on)}` : ''}<div className="text-slate-500">{r.cpt_code ? `CPT ${r.cpt_code}` : ''}{r.facility ? ` · ${r.facility}` : ''}</div></>)}
    </div>
    <Card title="Lab results">
      {labs.trends.filter((t) => t.points.length > 1).length > 0 && <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {labs.trends.filter((t) => t.points.length > 1).map((t) => <LineChart key={t.test.lab_test_id} title={t.test.test_name} unit={t.test.unit ?? ''}
          band={t.test.ref_low != null && t.test.ref_high != null ? [Number(t.test.ref_low), Number(t.test.ref_high)] : undefined}
          xFormat={(x) => new Date(x).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit' })}
          series={[{ name: t.test.test_name, color: SERIES_COLORS[0], points: t.points.map((p: any) => ({ x: new Date(p.at).getTime(), y: p.value, label: new Date(p.at).toLocaleString('en-US') + (p.critical ? ' · CRITICAL' : p.abnormal ? ' · abnormal' : '') })) }]} />)}
      </div>}
      {labs.orders.length === 0 ? <p className="text-sm text-slate-500">No lab orders</p> : <table className="w-full text-sm"><thead><tr className="text-start text-xs uppercase text-slate-500"><th className="py-1">Date</th><th>Test</th><th>Status</th><th>Result</th><th>Reference</th><th></th></tr></thead>
        <tbody>{labs.orders.map((o) => <tr key={o.lab_order_id} className="border-t"><td className="py-1.5">{fmtDate(o.ordered_at)}</td><td>{o.LabTest.test_name}</td>
          <td><Badge tone={STATUS_TONE[o.status]}>{o.status.replace('_', ' ')}</Badge></td><td><ResultCell o={o.status === 'completed' ? o : { ...o, LabResult: null }} /></td>
          <td className="text-xs text-slate-500">{o.LabTest.reference_range ?? ''}</td>
          <td>{o.status === 'completed' && o.LabResult?.report_file_url && <Button size="sm" variant="ghost" onClick={() => openBlob(`/lab/orders/${o.lab_order_id}/report`)}>Report</Button>}</td></tr>)}</tbody></table>}
    </Card>
    <Card title={pediatric ? 'Growth chart' : 'Vital sign trends'}><VitalsTrends rows={vitals} pediatric={pediatric} /></Card>

    <Modal open={!!edit} title={edit ? `${edit.row[PK[edit.kind]] ? 'Edit' : 'Add'} — ${TITLES[edit.kind]}` : ''} onClose={() => setEdit(null)}>
      {edit && <form onSubmit={save} className="space-y-3"><Alert>{error}</Alert>
        {edit.kind === 'problems' && <>
          <div className="grid grid-cols-3 gap-3"><Input label="ICD-10-CM *" value={edit.row.icd10_code} onChange={(e) => set('icd10_code', e.target.value.toUpperCase())} required />
            <div className="col-span-2"><Input label="Description *" value={edit.row.description} onChange={(e) => set('description', e.target.value)} required /></div></div>
          {icd.length > 0 && <ul className="max-h-40 overflow-auto rounded border text-sm">{icd.map((c) => <li key={c.code}><button type="button" className="w-full px-2 py-1 text-start hover:bg-slate-50"
            onClick={() => { setEdit({ ...edit, row: { ...edit.row, icd10_code: c.code, description: c.description } }); setIcd([]) }}><span className="font-mono">{c.code}</span> {c.description}</button></li>)}</ul>}
          <div className="grid grid-cols-3 gap-3"><Select label="Status" value={edit.row.status} onChange={(e) => set('status', e.target.value)}>{['active', 'resolved', 'inactive'].map((s) => <option key={s}>{s}</option>)}</Select>
            <Input label="Onset" type="date" value={edit.row.onset_date} onChange={(e) => set('onset_date', e.target.value)} />
            <Input label="Resolved" type="date" value={edit.row.resolved_date} onChange={(e) => set('resolved_date', e.target.value)} /></div>
        </>}
        {edit.kind === 'medications' && <>
          <Input label="Medication *" value={edit.row.name} onChange={(e) => set('name', e.target.value)} required />
          <div className="grid grid-cols-2 gap-3"><Input label="Dose" value={edit.row.dosage} onChange={(e) => set('dosage', e.target.value)} /><Input label="Frequency" value={edit.row.frequency} onChange={(e) => set('frequency', e.target.value)} />
            <Input label="Start" type="date" value={edit.row.start_date} onChange={(e) => set('start_date', e.target.value)} /><Input label="End" type="date" value={edit.row.end_date} onChange={(e) => set('end_date', e.target.value)} /></div>
          <Select label="Status" value={edit.row.status} onChange={(e) => set('status', e.target.value)}>{['active', 'discontinued', 'completed'].map((s) => <option key={s}>{s}</option>)}</Select>
        </>}
        {edit.kind === 'immunizations' && <>
          <Select label="Vaccine (CVX)" value={edit.row.cvx_code} onChange={(e) => { const c = cvx.find((x) => x.code === e.target.value); setEdit({ ...edit, row: { ...edit.row, cvx_code: e.target.value, vaccine_name: c?.name ?? edit.row.vaccine_name } }) }}>
            <option value="">— Other —</option>{cvx.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</Select>
          <Input label="Vaccine name *" value={edit.row.vaccine_name} onChange={(e) => set('vaccine_name', e.target.value)} required />
          <div className="grid grid-cols-3 gap-3"><Input label="Date given *" type="date" value={edit.row.administered_at} onChange={(e) => set('administered_at', e.target.value)} required />
            <Input label="Dose #" type="number" min={1} value={edit.row.dose_number} onChange={(e) => set('dose_number', e.target.value)} /><Input label="Lot #" value={edit.row.lot_number} onChange={(e) => set('lot_number', e.target.value)} /></div>
          <Input label="Notes" value={edit.row.notes} onChange={(e) => set('notes', e.target.value)} />
        </>}
        {edit.kind === 'surgeries' && <>
          <Input label="Procedure *" value={edit.row.procedure_name} onChange={(e) => set('procedure_name', e.target.value)} required />
          <div className="grid grid-cols-2 gap-3"><Input label="CPT code" value={edit.row.cpt_code} onChange={(e) => set('cpt_code', e.target.value)} /><Input label="Date" type="date" value={edit.row.performed_on} onChange={(e) => set('performed_on', e.target.value)} /></div>
          <Input label="Facility" value={edit.row.facility} onChange={(e) => set('facility', e.target.value)} /><Input label="Notes" value={edit.row.notes} onChange={(e) => set('notes', e.target.value)} />
        </>}
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}
