import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useAppSelector, useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, Select, Table, Textarea, fmtDate, fmtDateTime } from '../../components/ui'
import DictationButton, { dictationSupported } from '../../components/Dictation'
import RxEditor from './RxEditor'
import LabOrderForm from '../lab/LabOrderForm'
import { PRIORITY_TONE, ResultCell, STATUS_TONE } from '../lab/LabWorklist'

/** UC-14 encounter workspace: vitals (UC-09), SOAP notes (UC-10), prescriptions (UC-11), images, referrals, nursing, discharge (F-057). */
const ageYears = (dob: string) => { const d = new Date(dob + 'T00:00:00'), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a }
const cToF = (c: any) => (c == null ? null : Math.round((Number(c) * 9 / 5 + 32) * 10) / 10)
const kgToLb = (k: any) => (k == null ? null : Math.round((Number(k) / 0.45359237) * 10) / 10)
const cmToIn = (c: any) => (c == null ? null : Math.round((Number(c) / 2.54) * 10) / 10)
const FLAG_LABEL: Record<string, string> = { systolic: 'Systolic', diastolic: 'Diastolic', temperature_c: 'Temp', pulse_bpm: 'Pulse', spo2_percent: 'SpO₂', respiratory_rate: 'Resp', bmi: 'BMI' }
const SOAP: [string, string][] = [['subjective', 'Subjective'], ['objective', 'Objective'], ['assessment', 'Assessment'], ['plan', 'Plan']]
const emptyVitals = { blood_pressure: '', temperature_f: '', pulse_bpm: '', respiratory_rate: '', spo2_percent: '', weight_lb: '', height_in: '', head_circumference_cm: '' }
const blank = (o: Record<string, any>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]))

function readFileAsDataUrl(f: File) { return new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f) }) }

export default function Encounter() {
  const { id } = useParams(); const can = useCan(); const me = useAppSelector((s) => s.auth.user)!
  const [v, setV] = useState<any>(null); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)
  const [vitals, setVitals] = useState<any>(emptyVitals)
  const [note, setNote] = useState<any | null>(null); const [templates, setTemplates] = useState<any[]>([])
  const [addendum, setAddendum] = useState<{ of: any; text: string } | null>(null)
  const [rxOpen, setRxOpen] = useState(false); const [labOpen, setLabOpen] = useState(false); const [signRx, setSignRx] = useState<{ rx: any; password: string; override: string } | null>(null)
  const [img, setImg] = useState<{ file: File | null; image_type: string; description: string } | null>(null)
  const [ref, setRef] = useState<any | null>(null); const [doctors, setDoctors] = useState<any[]>([])
  const [care, setCare] = useState<any | null>(null); const [mar, setMar] = useState<any | null>(null); const [ds, setDs] = useState<any | null>(null)

  const load = useCallback(async () => {
    try { setV((await api.get(`/clinical/visits/${id}`)).data) } catch (err) { setError(errorMessage(err)) }
  }, [id])
  useEffect(() => { load() }, [load])
  if (!v) return error ? <Alert>{error}</Alert> : <p className="text-slate-500">Loading…</p>

  const p = v.MedicalRecord.Patient; const age = ageYears(p.date_of_birth); const open = v.status === 'open'
  const critical = p.PatientAllergies.filter((a: any) => a.is_critical)
  const notes = [...v.ClinicalNotes].sort((a: any, b: any) => +new Date(a.created_at) - +new Date(b.created_at))
  const run = async (fn: () => Promise<unknown>, ok?: string) => { setError(null); try { await fn(); if (ok) setNotice(ok); await load(); return true } catch (err) { setError(errorMessage(err)); return false } }

  async function saveVitals(e: FormEvent) {
    e.preventDefault()
    if (await run(() => api.post(`/clinical/visits/${id}/vitals`, blank(vitals)), 'Vital signs recorded.')) setVitals(emptyVitals)
  }
  async function openNote(existing?: any) {
    setError(null)
    if (!templates.length) api.get('/clinical/templates').then((r) => setTemplates(r.data))
    setNote(existing ? { ...existing, follow_up_at: existing.follow_up_at ? existing.follow_up_at.slice(0, 10) : '' }
      : { note_type: can('notes.write') ? 'SOAP' : 'nursing', subjective: '', objective: '', assessment: '', plan: '', follow_up_at: '', template_id: null })
  }
  function applyTemplate(tid: string) {
    const t = templates.find((x) => String(x.template_id) === tid); if (!t) return
    setNote({ ...note, template_id: t.template_id, ...Object.fromEntries(SOAP.map(([k]) => [k, [note[k], t[k]].filter(Boolean).join(note[k] ? '\n' : '')])) })
  }
  async function saveNote(finalize: boolean) {
    const body = { ...blank({ subjective: note.subjective, objective: note.objective, assessment: note.assessment, plan: note.plan, follow_up_at: note.follow_up_at }), note_type: note.note_type, template_id: note.template_id ?? null, finalize }
    if (finalize && !window.confirm('Finalize this note? Finalized notes are locked; later changes become addenda.')) return
    if (await run(() => note.note_id ? api.put(`/clinical/notes/${note.note_id}`, body) : api.post(`/clinical/visits/${id}/notes`, body), finalize ? 'Note finalized.' : 'Draft saved.')) setNote(null)
  }
  async function uploadImage(e: FormEvent) {
    e.preventDefault(); if (!img?.file) return
    const dataUrl = await readFileAsDataUrl(img.file)
    if (await run(() => api.post(`/clinical/visits/${id}/images`, { dataUrl, image_type: img.image_type, description: img.description || null }), 'Image uploaded.')) setImg(null)
  }
  async function openReferral() { setError(null); setDoctors((await api.get('/reference/doctors')).data); setRef({ referred_to_user_id: '', referred_to: '', specialty: '', reason: '', follow_up_at: '' }) }

  const canNursing = can('nursing.write'); const canDoctor = can('notes.write')
  return <div className="space-y-4">
    {critical.length > 0 && <div role="alert" className="rounded-md border-2 border-red-500 bg-red-50 px-4 py-3 text-red-900"><b>⚠ CRITICAL ALLERGIES:</b> {critical.map((a: any) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(' · ')}</div>}
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-surface p-4 shadow-card">
      <div>
        <h1 className="text-xl font-semibold"><Link to={`/patients/${p.patient_id}`} className="hover:underline">{p.full_name}</Link></h1>
        <div className="text-sm text-slate-600">MRN <span className="font-mono">{p.mrn}</span> · {fmtDate(p.date_of_birth)} ({age} y) · {p.gender}
          {p.PatientAllergies.length > 0 && !critical.length && <> · Allergies: {p.PatientAllergies.map((a: any) => a.allergen).join(', ')}</>}</div>
        <div className="mt-1 flex flex-wrap gap-1 text-sm"><Badge tone={v.visit_type === 'Emergency' ? 'red' : v.visit_type === 'IPD' ? 'amber' : 'blue'}>{v.visit_type}</Badge>
          <Badge tone={open ? 'green' : 'slate'}>{v.status}</Badge><span className="text-slate-600">Started {fmtDateTime(v.admitted_at ?? v.created_at)} · {v.doctor?.full_name ?? 'No attending'}{v.Ward ? ` · ${v.Ward.name} bed ${v.bed_number ?? '?'}` : ''}</span></div>
        {v.chief_complaint && <div className="mt-1 text-sm"><b>Chief complaint:</b> {v.chief_complaint}</div>}
      </div>
      <div className="flex flex-wrap gap-2">
        {open && canDoctor && v.visit_type === 'OPD' && <Button size="sm" onClick={() => window.confirm('Complete this visit?') && run(() => api.post(`/clinical/visits/${id}/complete`), 'Visit completed.')}>Complete visit</Button>}
        {can('discharge.write') && !v.DischargeSummary && v.visit_type !== 'OPD' && <Button size="sm" onClick={() => { setError(null); setDs({ summary_text: '', diagnosis: '', discharge_medications: '', follow_up_instructions: '', discharge: true }) }}>Discharge summary</Button>}
        {v.DischargeSummary && <Button size="sm" variant="secondary" onClick={() => openBlob(`/clinical/visits/${id}/discharge-summary.pdf`)}>Discharge summary PDF</Button>}
      </div>
    </div>
    <Alert tone="green">{notice}</Alert><Alert>{!note && !rxOpen && !labOpen && !img && !ref && !care && !mar && !ds && !addendum && !signRx ? error : null}</Alert>

    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Vital signs" className="xl:col-span-2">
        {open && can('vitals.record') && <form onSubmit={saveVitals} className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
          <Input label="BP (mmHg)" placeholder="120/80" value={vitals.blood_pressure} onChange={(e) => setVitals({ ...vitals, blood_pressure: e.target.value })} />
          <Input label="Temp (°F)" type="number" step="0.1" value={vitals.temperature_f} onChange={(e) => setVitals({ ...vitals, temperature_f: e.target.value })} />
          <Input label="Pulse (bpm)" type="number" value={vitals.pulse_bpm} onChange={(e) => setVitals({ ...vitals, pulse_bpm: e.target.value })} />
          <Input label="Resp (/min)" type="number" value={vitals.respiratory_rate} onChange={(e) => setVitals({ ...vitals, respiratory_rate: e.target.value })} />
          <Input label="SpO₂ (%)" type="number" value={vitals.spo2_percent} onChange={(e) => setVitals({ ...vitals, spo2_percent: e.target.value })} />
          <Input label="Weight (lb)" type="number" step="0.1" value={vitals.weight_lb} onChange={(e) => setVitals({ ...vitals, weight_lb: e.target.value })} />
          <Input label="Height (in)" type="number" step="0.1" value={vitals.height_in} onChange={(e) => setVitals({ ...vitals, height_in: e.target.value })} />
          {age < 3 ? <Input label="Head circ. (cm)" type="number" step="0.1" value={vitals.head_circumference_cm} onChange={(e) => setVitals({ ...vitals, head_circumference_cm: e.target.value })} />
            : <div className="flex items-end"><Button type="submit" className="w-full">Record</Button></div>}
          {age < 3 && <div className="col-span-2 sm:col-span-4"><Button type="submit">Record</Button></div>}
        </form>}
        <Table rows={v.VitalSigns} rowKey={(r: any) => r.vital_id} empty="No vitals yet" columns={[
          { key: 't', header: 'Time', render: (r: any) => fmtDateTime(r.created_at) },
          { key: 'bp', header: 'BP', render: (r: any) => r.blood_pressure ?? '—' }, { key: 'tp', header: '°F', render: (r: any) => cToF(r.temperature_c) ?? '—' },
          { key: 'p', header: 'Pulse', render: (r: any) => r.pulse_bpm ?? '—' }, { key: 's', header: 'SpO₂', render: (r: any) => r.spo2_percent ?? '—' },
          { key: 'w', header: 'Wt lb', render: (r: any) => kgToLb(r.weight_kg) ?? '—' }, { key: 'h', header: 'Ht in', render: (r: any) => cmToIn(r.height_cm) ?? '—' },
          { key: 'b', header: 'BMI', render: (r: any) => r.bmi ?? '—' },
          { key: 'f', header: 'Flags', render: (r: any) => <div className="flex flex-wrap gap-1">{Object.entries(r.abnormal_flags ?? {}).map(([k, f]: any) =>
            <Badge key={k} tone={f.startsWith('critical') ? 'red' : 'amber'}>{f.startsWith('critical') ? '‼ ' : ''}{FLAG_LABEL[k] ?? k} {f.replace('critical_', '')}</Badge>)}</div> },
          { key: 'by', header: 'By', render: (r: any) => r.recorder?.full_name }]} />
      </Card>

      <Card title="Clinical notes" actions={open && (canDoctor || canNursing) && <Button size="sm" onClick={() => openNote()}>New note</Button>}>
        {notes.length === 0 && <p className="text-sm text-slate-500">No notes yet.</p>}
        <ul className="space-y-3">{notes.map((n: any) => <li key={n.note_id} className={`rounded-md border p-3 text-sm ${n.note_type === 'addendum' ? 'ms-6 border-dashed' : ''}`}>
          <div className="mb-1 flex flex-wrap items-center gap-2"><Badge tone={n.status === 'final' ? 'green' : 'amber'}>{n.status}</Badge><b>{n.note_type === 'addendum' ? 'Addendum' : n.note_type}</b>
            <span className="text-slate-500">{n.author?.full_name} · {fmtDateTime(n.finalized_at ?? n.updated_at)}</span>
            {n.follow_up_at && <Badge tone="blue">Follow-up {fmtDate(n.follow_up_at.slice(0, 10))}</Badge>}
            <span className="ms-auto flex gap-1">
              {n.status === 'draft' && Number(n.author_user_id) === me.user_id && <><Button size="sm" variant="ghost" onClick={() => openNote(n)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => window.confirm('Delete this draft?') && run(() => api.delete(`/clinical/notes/${n.note_id}`))}>Delete</Button></>}
              {n.status === 'final' && n.note_type !== 'addendum' && (canDoctor || canNursing) && <Button size="sm" variant="ghost" onClick={() => { setError(null); setAddendum({ of: n, text: '' }) }}>Addendum</Button>}
            </span></div>
          {n.note_type === 'addendum' ? <p className="whitespace-pre-wrap">{n.plan}</p>
            : SOAP.filter(([k]) => n[k]).map(([k, l]) => <p key={k} className="whitespace-pre-wrap"><b>{l[0]}:</b> {n[k]}</p>)}
        </li>)}</ul>
      </Card>

      <Card title="Prescriptions" actions={open && can('prescriptions.write') && <Button size="sm" onClick={() => { setError(null); setRxOpen(true) }}>New prescription</Button>}>
        {v.Prescriptions.length === 0 && <p className="text-sm text-slate-500">No prescriptions.</p>}
        <ul className="space-y-3">{v.Prescriptions.map((rx: any) => <li key={rx.prescription_id} className="rounded-md border p-3 text-sm">
          <div className="mb-1 flex flex-wrap items-center gap-2"><b>Rx #{rx.prescription_id}</b><Badge tone={rx.status === 'signed' ? 'green' : rx.status === 'cancelled' ? 'red' : rx.status === 'draft' ? 'amber' : 'blue'}>{rx.status}</Badge>
            <span className="text-slate-500">{rx.doctor?.full_name} · {fmtDateTime(rx.signed_at ?? rx.prescribed_at)}</span>
            <span className="ms-auto flex gap-1">
              {rx.status === 'draft' && Number(rx.doctor_user_id) === me.user_id && <Button size="sm" onClick={() => { setError(null); setSignRx({ rx, password: '', override: '' }) }}>Sign</Button>}
              {rx.status !== 'draft' && rx.status !== 'cancelled' && <Button size="sm" variant="ghost" onClick={() => openBlob(`/clinical/prescriptions/${rx.prescription_id}/pdf`)}>Print</Button>}
              {['draft', 'signed'].includes(rx.status) && can('prescriptions.write') && <Button size="sm" variant="ghost" onClick={() => window.confirm('Cancel this prescription?') && run(() => api.post(`/clinical/prescriptions/${rx.prescription_id}/cancel`), 'Prescription cancelled.')}>Cancel</Button>}
            </span></div>
          <ul className="list-disc ps-5">{rx.items.map((it: any) => <li key={it.prescription_item_id}>{it.Medicine?.generic_name} {it.Medicine?.strength} — {it.dosage}, {it.frequency}{it.duration ? `, ${it.duration}` : ''}{it.quantity ? ` (#${it.quantity})` : ''}{it.instructions ? `. ${it.instructions}` : ''}</li>)}</ul>
          {rx.override_reason && <p className="mt-1 text-amber-800">Override: {rx.override_reason}</p>}
          {rx.e_signature && <p className="mt-1 font-mono text-xs text-slate-500">{rx.e_signature}</p>}
        </li>)}</ul>
      </Card>

      <Card title="Lab and imaging orders" actions={open && can('lab.order') && <Button size="sm" onClick={() => { setError(null); setLabOpen(true) }}>Order tests</Button>}>
        <Table rows={v.LabOrders} rowKey={(o: any) => o.lab_order_id} empty="No lab orders" columns={[
          { key: 't', header: 'Test', render: (o: any) => <>{o.LabTest.test_name} <Badge tone={PRIORITY_TONE[o.priority]}>{o.priority}</Badge></> },
          { key: 's', header: 'Status', render: (o: any) => <Badge tone={STATUS_TONE[o.status]}>{o.status.replace('_', ' ')}</Badge> },
          { key: 'r', header: 'Result', render: (o: any) => <ResultCell o={{ ...o, LabResult: o.status === 'completed' ? o.LabResult : null }} /> },
          { key: 'ref', header: 'Reference', render: (o: any) => <span className="text-xs text-slate-500">{o.LabTest.reference_range ?? ''}</span> },
          { key: 'x', header: '', render: (o: any) => <div className="flex justify-end gap-1">
            {o.status === 'completed' && o.LabResult?.report_file_url && <Button size="sm" variant="ghost" onClick={() => openBlob(`/lab/orders/${o.lab_order_id}/report`)}>Report</Button>}
            {['ordered', 'collected'].includes(o.status) && can('lab.order') && <Button size="sm" variant="ghost" onClick={() => { const reason = window.prompt('Reason for cancelling this order?'); if (reason) run(() => api.post(`/lab/orders/${o.lab_order_id}/cancel`, { reason }), 'Lab order cancelled.') }}>Cancel</Button>}
          </div> }]} />
      </Card>

      <Card title="Medical images" actions={open && can('images.upload') && <Button size="sm" variant="secondary" onClick={() => { setError(null); setImg({ file: null, image_type: 'X-ray', description: '' }) }}>Upload</Button>}>
        <Table rows={v.MedicalImages} rowKey={(r: any) => r.image_id} empty="No images" columns={[
          { key: 't', header: 'Type', render: (r: any) => r.image_type }, { key: 'd', header: 'Description', render: (r: any) => r.description ?? '' },
          { key: 'u', header: 'Uploaded', render: (r: any) => `${fmtDateTime(r.created_at)} · ${r.uploader?.full_name ?? ''}` },
          { key: 'v', header: '', render: (r: any) => <Button size="sm" variant="ghost" onClick={() => openBlob(`/clinical/images/${r.image_id}/file`)}>View</Button> }]} />
      </Card>

      <Card title="Referrals" actions={open && canDoctor && <Button size="sm" variant="secondary" onClick={openReferral}>Refer</Button>}>
        <Table rows={v.Referrals} rowKey={(r: any) => r.referral_id} empty="No referrals" columns={[
          { key: 'to', header: 'To', render: (r: any) => `${r.referred_to}${r.specialty ? ` (${r.specialty})` : ''}` }, { key: 'r', header: 'Reason', render: (r: any) => r.reason },
          { key: 's', header: 'Status', render: (r: any) => <Badge tone={r.status === 'accepted' || r.status === 'completed' ? 'green' : r.status === 'declined' ? 'red' : 'blue'}>{r.status}</Badge> },
          { key: 'l', header: '', render: (r: any) => canDoctor && <Button size="sm" variant="ghost" onClick={() => openBlob(`/clinical/referrals/${r.referral_id}/letter.pdf`)}>Letter</Button> }]} />
      </Card>

      {(canNursing || canDoctor) && <Card title="Nursing care plans" actions={open && <Button size="sm" variant="secondary" onClick={() => { setError(null); setCare({ goal: '', interventions: '' }) }}>Add</Button>}>
        <Table rows={v.CarePlans} rowKey={(r: any) => r.care_plan_id} empty="No care plans" columns={[
          { key: 'g', header: 'Goal', render: (r: any) => r.goal }, { key: 'i', header: 'Interventions', render: (r: any) => r.interventions ?? '' },
          { key: 'a', header: 'By', render: (r: any) => r.author?.full_name },
          { key: 's', header: 'Status', render: (r: any) => open ? <select aria-label="Care plan status" className="rounded border px-1 py-0.5 text-sm" value={r.status}
            onChange={(e) => run(() => api.put(`/clinical/care-plans/${r.care_plan_id}`, { status: e.target.value }))}>{['active', 'met', 'discontinued'].map((s) => <option key={s}>{s}</option>)}</select> : r.status }]} />
      </Card>}

      {(canNursing || canDoctor) && <Card title="Medication administration record" actions={open && canNursing && <Button size="sm" variant="secondary" onClick={() => { setError(null); setMar({ prescription_item_id: '', medicine_name: '', dose_given: '', route: 'PO', notes: '' }) }}>Record dose</Button>}>
        <Table rows={v.MedicationAdministrations} rowKey={(r: any) => r.administration_id} empty="No doses recorded" columns={[
          { key: 't', header: 'Time', render: (r: any) => fmtDateTime(r.administered_at) }, { key: 'm', header: 'Medicine', render: (r: any) => r.medicine_name },
          { key: 'd', header: 'Dose', render: (r: any) => `${r.dose_given}${r.route ? ' ' + r.route : ''}` }, { key: 'n', header: 'Nurse', render: (r: any) => r.nurse?.full_name },
          { key: 'x', header: 'Notes', render: (r: any) => r.notes ?? '' }]} />
      </Card>}

      {v.DischargeSummary && <Card title="Discharge summary" className="xl:col-span-2">
        <dl className="grid gap-2 text-sm sm:grid-cols-[12rem_1fr]">
          <dt className="text-slate-500">Diagnosis</dt><dd>{v.DischargeSummary.diagnosis ?? '—'}</dd>
          <dt className="text-slate-500">Summary</dt><dd className="whitespace-pre-wrap">{v.DischargeSummary.summary_text}</dd>
          <dt className="text-slate-500">Discharge medications</dt><dd className="whitespace-pre-wrap">{v.DischargeSummary.discharge_medications ?? '—'}</dd>
          <dt className="text-slate-500">Follow-up</dt><dd className="whitespace-pre-wrap">{v.DischargeSummary.follow_up_instructions ?? '—'}</dd>
          <dt className="text-slate-500">By</dt><dd>{v.DischargeSummary.doctor?.full_name} · {fmtDateTime(v.DischargeSummary.created_at)}</dd></dl>
      </Card>}
    </div>

    <Modal open={!!note} title={note?.note_id ? 'Edit draft note' : 'New note'} onClose={() => setNote(null)} wide>
      {note && <div className="space-y-3"><Alert>{error}</Alert>
        <div className="grid gap-3 sm:grid-cols-3">
          <Select label="Type" value={note.note_type} onChange={(e) => setNote({ ...note, note_type: e.target.value })} disabled={!!note.note_id}>
            {canDoctor && <option value="SOAP">SOAP</option>}{canDoctor && <option value="progress">Progress</option>}{canNursing && <option value="nursing">Nursing</option>}</Select>
          <Select label="Template" value={note.template_id ?? ''} onChange={(e) => applyTemplate(e.target.value)}><option value="">—</option>{templates.map((t) => <option key={t.template_id} value={t.template_id}>{t.name}</option>)}</Select>
          <Input label="Follow-up date" type="date" value={note.follow_up_at ?? ''} onChange={(e) => setNote({ ...note, follow_up_at: e.target.value })} />
        </div>
        {!dictationSupported && <p className="text-xs text-slate-500">Voice dictation needs Chrome, Edge or Safari.</p>}
        {SOAP.map(([k, l]) => <div key={k}><div className="mb-1 flex items-center justify-between"><span className="text-sm font-medium text-slate-700">{l}{note.note_type === 'SOAP' && k !== 'objective' ? ' *' : ''}</span>
          <DictationButton onText={(t) => setNote((n: any) => ({ ...n, [k]: n[k] ? `${n[k]} ${t}` : t }))} /></div>
          <textarea aria-label={l} rows={3} className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" value={note[k] ?? ''} onChange={(e) => setNote({ ...note, [k]: e.target.value })} /></div>)}
        <div className="flex gap-2"><Button variant="secondary" onClick={() => saveNote(false)}>Save draft</Button><Button onClick={() => saveNote(true)}>Finalize & sign</Button></div>
      </div>}
    </Modal>
    <Modal open={!!addendum} title="Addendum" onClose={() => setAddendum(null)}>
      {addendum && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/notes/${addendum.of.note_id}/addendum`, { text: addendum.text }), 'Addendum added.')) setAddendum(null) }}>
        <Alert>{error}</Alert><p className="text-sm text-slate-600">The original note stays unchanged. The addendum is time-stamped and signed by you.</p>
        <Textarea label="Addendum text" rows={4} value={addendum.text} onChange={(e) => setAddendum({ ...addendum, text: e.target.value })} required />
        <Button type="submit">Add addendum</Button></form>}
    </Modal>
    <Modal open={rxOpen} title="New prescription" onClose={() => setRxOpen(false)} wide>
      {rxOpen && <RxEditor visitId={v.visit_id} onDone={() => { setRxOpen(false); setNotice('Prescription saved.'); load() }} />}
    </Modal>
    <Modal open={labOpen} title="Order lab tests" onClose={() => setLabOpen(false)} wide>
      {labOpen && <LabOrderForm visitId={v.visit_id} onDone={() => { setLabOpen(false); setNotice('Lab order sent to the laboratory.'); load() }} />}
    </Modal>
    <Modal open={!!signRx} title={`Sign Rx #${signRx?.rx.prescription_id ?? ''}`} onClose={() => setSignRx(null)}>
      {signRx && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/prescriptions/${signRx.rx.prescription_id}/sign`, { signature_password: signRx.password, override_reason: signRx.override || null }), 'Prescription signed.')) setSignRx(null) }}>
        <Alert>{error}</Alert>
        <Textarea label="Override reason (only if a critical safety warning applies)" rows={2} value={signRx.override} onChange={(e) => setSignRx({ ...signRx, override: e.target.value })} />
        <Input label="Your password (e-signature)" type="password" value={signRx.password} onChange={(e) => setSignRx({ ...signRx, password: e.target.value })} required />
        <Button type="submit">Sign</Button></form>}
    </Modal>
    <Modal open={!!img} title="Upload medical image" onClose={() => setImg(null)}>
      {img && <form className="space-y-3" onSubmit={uploadImage}><Alert>{error}</Alert>
        <Select label="Type" value={img.image_type} onChange={(e) => setImg({ ...img, image_type: e.target.value })}>{['X-ray', 'MRI', 'CT', 'Ultrasound', 'ECG', 'Photo', 'Document', 'Other'].map((t) => <option key={t}>{t}</option>)}</Select>
        <Input label="File (JPEG, PNG or PDF)" type="file" accept="image/jpeg,image/png,application/pdf" onChange={(e) => setImg({ ...img, file: e.target.files?.[0] ?? null })} required />
        <Input label="Description" value={img.description} onChange={(e) => setImg({ ...img, description: e.target.value })} />
        <Button type="submit" disabled={!img.file}>Upload</Button></form>}
    </Modal>
    <Modal open={!!ref} title="Refer patient" onClose={() => setRef(null)}>
      {ref && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/visits/${id}/referrals`, blank(ref)), 'Referral sent.')) setRef(null) }}><Alert>{error}</Alert>
        <Select label="Doctor in this facility (optional)" value={ref.referred_to_user_id} onChange={(e) => { const d = doctors.find((x) => String(x.user_id) === e.target.value); setRef({ ...ref, referred_to_user_id: e.target.value, referred_to: d?.full_name ?? ref.referred_to, specialty: d?.specialty ?? ref.specialty }) }}>
          <option value="">External provider</option>{doctors.filter((d) => d.user_id !== me.user_id).map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}{d.specialty ? ` (${d.specialty})` : ''}</option>)}</Select>
        <Input label="Refer to *" value={ref.referred_to} onChange={(e) => setRef({ ...ref, referred_to: e.target.value })} required />
        <Input label="Specialty" value={ref.specialty} onChange={(e) => setRef({ ...ref, specialty: e.target.value })} />
        <Textarea label="Reason *" rows={3} value={ref.reason} onChange={(e) => setRef({ ...ref, reason: e.target.value })} required />
        <Input label="See by" type="date" value={ref.follow_up_at} onChange={(e) => setRef({ ...ref, follow_up_at: e.target.value })} />
        <Button type="submit">Send referral</Button></form>}
    </Modal>
    <Modal open={!!care} title="Care plan" onClose={() => setCare(null)}>
      {care && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/visits/${id}/care-plans`, blank(care)), 'Care plan added.')) setCare(null) }}><Alert>{error}</Alert>
        <Textarea label="Goal *" rows={2} value={care.goal} onChange={(e) => setCare({ ...care, goal: e.target.value })} required />
        <Textarea label="Interventions" rows={3} value={care.interventions} onChange={(e) => setCare({ ...care, interventions: e.target.value })} />
        <Button type="submit">Save</Button></form>}
    </Modal>
    <Modal open={!!mar} title="Record medication given" onClose={() => setMar(null)}>
      {mar && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/visits/${id}/medication-administrations`, blank(mar)), 'Dose recorded.')) setMar(null) }}><Alert>{error}</Alert>
        <Select label="From prescription" value={mar.prescription_item_id} onChange={(e) => {
          const it = v.Prescriptions.flatMap((r: any) => r.status === 'cancelled' ? [] : r.items).find((x: any) => String(x.prescription_item_id) === e.target.value)
          setMar({ ...mar, prescription_item_id: e.target.value, medicine_name: it ? `${it.Medicine.generic_name} ${it.Medicine.strength ?? ''}`.trim() : mar.medicine_name, dose_given: it?.dosage ?? mar.dose_given })
        }}><option value="">— Other / verbal order —</option>
          {v.Prescriptions.filter((r: any) => r.status !== 'cancelled' && r.status !== 'draft').flatMap((r: any) => r.items).map((it: any) => <option key={it.prescription_item_id} value={it.prescription_item_id}>{it.Medicine?.generic_name} {it.dosage} {it.frequency}</option>)}</Select>
        <Input label="Medicine *" value={mar.medicine_name} onChange={(e) => setMar({ ...mar, medicine_name: e.target.value })} required />
        <div className="grid grid-cols-2 gap-3"><Input label="Dose given *" value={mar.dose_given} onChange={(e) => setMar({ ...mar, dose_given: e.target.value })} required />
          <Select label="Route" value={mar.route} onChange={(e) => setMar({ ...mar, route: e.target.value })}>{['PO', 'IV', 'IM', 'SC', 'SL', 'INH', 'TOP', 'PR', 'Other'].map((r) => <option key={r}>{r}</option>)}</Select></div>
        <Textarea label="Notes" rows={2} value={mar.notes} onChange={(e) => setMar({ ...mar, notes: e.target.value })} />
        <Button type="submit">Record</Button></form>}
    </Modal>
    <Modal open={!!ds} title="Discharge summary" onClose={() => setDs(null)} wide>
      {ds && <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/clinical/visits/${id}/discharge-summary`, { ...blank(ds), discharge: ds.discharge }), 'Discharge summary saved.')) setDs(null) }}><Alert>{error}</Alert>
        <Input label="Final diagnosis" value={ds.diagnosis} onChange={(e) => setDs({ ...ds, diagnosis: e.target.value })} />
        <Textarea label="Hospital course / summary *" rows={5} value={ds.summary_text} onChange={(e) => setDs({ ...ds, summary_text: e.target.value })} required />
        <Textarea label="Discharge medications" rows={3} value={ds.discharge_medications} onChange={(e) => setDs({ ...ds, discharge_medications: e.target.value })} />
        <Textarea label="Follow-up instructions" rows={3} value={ds.follow_up_instructions} onChange={(e) => setDs({ ...ds, follow_up_instructions: e.target.value })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ds.discharge} onChange={(e) => setDs({ ...ds, discharge: e.target.checked })} /> Discharge the patient now</label>
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}
