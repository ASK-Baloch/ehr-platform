import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { BLOOD_GROUPS, GENDERS, SEVERITIES, US_STATES } from '../../lib/constants'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, Select, Table, fmtDate, fmtDateTime } from '../../components/ui'
import WebcamCapture from '../../components/WebcamCapture'
import ClinicalTab from '../clinical/ClinicalTab'
import { BillingTab } from '../billing/BillingTab'
import ConsentPanel from '../../components/ConsentPanel'

const age = (dob: string) => { const d = new Date(dob + 'T00:00:00'), n = new Date(); let a = n.getFullYear() - d.getFullYear(); if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--; return a }

type SubKind = 'emergency-contacts' | 'insurance' | 'allergies' | 'family-history'
const SUB_FIELDS: Record<SubKind, { k: string; label: string; type?: string; options?: string[]; check?: boolean; required?: boolean }[]> = {
  'emergency-contacts': [{ k: 'name', label: 'Name', required: true }, { k: 'relationship', label: 'Relationship', required: true }, { k: 'phone', label: 'Phone', required: true }, { k: 'email', label: 'Email' }],
  insurance: [{ k: 'provider_name', label: 'Insurance company', required: true }, { k: 'policy_number', label: 'Member ID / policy #', required: true }, { k: 'group_number', label: 'Group #' },
    { k: 'payer_id', label: 'Payer ID' }, { k: 'subscriber_name', label: 'Subscriber' }, { k: 'subscriber_relationship', label: 'Relationship', options: ['self', 'spouse', 'child', 'other'] },
    { k: 'valid_until', label: 'Valid until', type: 'date' }, { k: 'is_primary', label: 'Primary', check: true }],
  allergies: [{ k: 'allergen', label: 'Allergen', required: true }, { k: 'reaction', label: 'Reaction' }, { k: 'severity', label: 'Severity', options: SEVERITIES }, { k: 'is_critical', label: 'Critical allergy', check: true }],
  'family-history': [{ k: 'relationship', label: 'Relative', required: true }, { k: 'condition_name', label: 'Condition', required: true }, { k: 'notes', label: 'Notes' }],
}
const SUB_TITLES: Record<SubKind, string> = { 'emergency-contacts': 'Emergency contact', insurance: 'Insurance', allergies: 'Allergy', 'family-history': 'Family history' }
const SUB_PK: Record<SubKind, string> = { 'emergency-contacts': 'contact_id', insurance: 'patient_insurance_id', allergies: 'patient_allergy_id', 'family-history': 'family_history_id' }
const SUB_PERMS: Record<SubKind, string[]> = { 'emergency-contacts': ['patients.register'], insurance: ['patients.register', 'billing.manage'],
  allergies: ['patients.register', 'notes.write', 'vitals.record', 'prescriptions.write'], 'family-history': ['patients.register', 'notes.write', 'nursing.write'] }

export default function PatientChart() {
  const { id } = useParams(); const [params] = useSearchParams(); const can = useCan(); const navigate = useNavigate()
  const [p, setP] = useState<any>(null); const [hist, setHist] = useState<{ visits: any[]; appointments: any[] }>({ visits: [], appointments: [] })
  const [tab, setTab] = useState<'overview' | 'clinical' | 'history' | 'billing' | 'privacy'>((['clinical', 'billing', 'privacy'].includes(params.get('tab') ?? '') ? params.get('tab') : 'overview') as any)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [sub, setSub] = useState<{ kind: SubKind; row: any } | null>(null)
  const [edit, setEdit] = useState<any | null>(null); const [photoOpen, setPhotoOpen] = useState(false)
  const [admit, setAdmit] = useState<any | null>(null); const [wards, setWards] = useState<any[]>([]); const [doctors, setDoctors] = useState<any[]>([])
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(params.get('registered') ? 'Patient registered.' : null)

  const load = useCallback(async () => {
    const r = await api.get(`/patients/${id}`); setP(r.data)
    api.get(`/patients/${id}/visits`).then((h) => setHist(h.data))
    if (r.data.photo_url) api.get(`/patients/${id}/photo`, { responseType: 'blob' }).then((b) => setPhotoUrl(URL.createObjectURL(b.data))).catch(() => {})
  }, [id])
  useEffect(() => { load() }, [load])
  if (!p) return <p className="text-slate-500">Loading…</p>

  const critical = p.PatientAllergies.filter((a: any) => a.is_critical)
  const admitted = hist.visits.find((v) => ['IPD', 'Emergency'].includes(v.visit_type) && !v.discharged_at && v.status === 'open')

  async function saveSub(e: FormEvent) {
    e.preventDefault(); setError(null)
    const { kind, row } = sub!; const pk = row[SUB_PK[kind]]
    const body = Object.fromEntries(SUB_FIELDS[kind].map((f) => [f.k, f.check ? !!row[f.k] : row[f.k] || null]))
    try { if (pk) await api.put(`/patients/${id}/${kind}/${pk}`, body); else await api.post(`/patients/${id}/${kind}`, body); setSub(null); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function removeSub(kind: SubKind, row: any) {
    if (!window.confirm(`Remove this ${SUB_TITLES[kind].toLowerCase()}?`)) return
    await api.delete(`/patients/${id}/${kind}/${row[SUB_PK[kind]]}`); load()
  }
  async function saveEdit(e: FormEvent) {
    e.preventDefault(); setError(null)
    const body = Object.fromEntries(Object.entries(edit).filter(([k]) => ['full_name', 'date_of_birth', 'gender', 'blood_group', 'phone', 'email', 'address_line1', 'address_line2', 'city', 'state', 'zip', 'category', 'status', 'ssn'].includes(k)).map(([k, v]) => [k, v === '' ? null : v]))
    if (!body.ssn) delete body.ssn
    try { await api.put(`/patients/${id}`, body); setEdit(null); setNotice('Patient details updated.'); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function savePhoto(dataUrl: string) { try { await api.post(`/patients/${id}/photo`, { dataUrl }); setPhotoOpen(false); load() } catch (err) { setError(errorMessage(err)) } }
  async function openAdmit() {
    setError(null)
    const [w, d] = await Promise.all([api.get('/reference/wards'), api.get('/reference/doctors')]); setWards(w.data); setDoctors(d.data)
    setAdmit({ visit_type: 'IPD', ward_id: '', bed_number: '', doctor_user_id: '', chief_complaint: '' })
  }
  async function saveAdmit(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { await api.post(`/patients/${id}/admit`, Object.fromEntries(Object.entries(admit).map(([k, v]) => [k, v === '' ? null : v]))); setAdmit(null); setNotice('Patient admitted.'); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function startVisit() {
    setError(null)
    try { const r = await api.post('/clinical/visits', { patient_id: Number(id) }); navigate(`/visits/${r.data.visit_id}`) } catch (err) { setError(errorMessage(err)) }
  }
  async function discharge() {
    if (!window.confirm('Discharge this patient now?')) return
    try { await api.post(`/patients/${id}/discharge`); setNotice('Patient discharged.'); load() } catch (err) { setNotice(null); setError(errorMessage(err)) }
  }

  const subList = (kind: SubKind, rows: any[], render: (r: any) => React.ReactNode) => <Card title={({ 'emergency-contacts': 'Emergency contacts', insurance: 'Insurance', allergies: 'Allergies', 'family-history': 'Family history' } as Record<SubKind, string>)[kind]}
    actions={can(...SUB_PERMS[kind]) && <Button size="sm" variant="secondary" onClick={() => { setError(null); setSub({ kind, row: { is_primary: kind === 'insurance' } }) }}>Add</Button>}>
    {rows.length === 0 ? <p className="text-sm text-slate-500">{kind === 'allergies' ? 'No known allergies recorded' : 'None recorded'}</p>
      : <ul className="divide-y text-sm">{rows.map((r) => <li key={r[SUB_PK[kind]]} className="flex items-start justify-between gap-2 py-2"><div>{render(r)}</div>
        {can(...SUB_PERMS[kind]) && <div className="flex shrink-0 gap-1"><Button size="sm" variant="ghost" onClick={() => { setError(null); setSub({ kind, row: { ...r } }) }}>Edit</Button>
          <Button size="sm" variant="ghost" onClick={() => removeSub(kind, r)}>Remove</Button></div>}</li>)}</ul>}
  </Card>

  return <div className="space-y-4">
    <Alert tone="green">{notice}</Alert>
    {critical.length > 0 && <div role="alert" className="rounded-md border-2 border-red-500 bg-red-50 px-4 py-3 text-red-900"><b>⚠ CRITICAL ALLERGIES:</b> {critical.map((a: any) => `${a.allergen}${a.reaction ? ` (${a.reaction})` : ''}`).join(' · ')}</div>}
    <div className="flex flex-wrap items-start justify-between gap-4 rounded-lg border bg-surface p-4 shadow-card">
      <div className="flex gap-4">
        <button onClick={() => can('patients.register') && setPhotoOpen(true)} className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100 text-3xl text-slate-400" aria-label="Patient photo">
          {photoUrl ? <img src={photoUrl} alt="" className="h-full w-full object-cover" /> : '👤'}</button>
        <div>
          <h1 className="text-xl font-semibold">{p.full_name}</h1>
          <div className="text-sm text-slate-600">MRN <span className="font-mono">{p.mrn}</span> · {fmtDate(p.date_of_birth)} ({age(p.date_of_birth)} y) · {p.gender} · Blood {p.blood_group ?? '?'}</div>
          <div className="mt-1 flex gap-1"><Badge tone={p.category === 'Emergency' ? 'red' : p.category === 'IPD' ? 'amber' : 'slate'}>{p.category}</Badge>
            {admitted && <Badge tone="amber">Admitted {fmtDateTime(admitted.admitted_at)}{admitted.Ward ? ` · ${admitted.Ward.name} bed ${admitted.bed_number ?? '?'}` : ''}</Badge>}
            {p.status !== 'active' && <Badge>{p.status}</Badge>}</div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {can('notes.write') && <Button size="sm" onClick={startVisit}>Start visit</Button>}
        {admitted && can('patients.view_clinical') && <Link to={`/visits/${admitted.visit_id}`}><Button size="sm" variant="secondary">Open inpatient chart</Button></Link>}
        {can('appointments.manage') && <Link to={`/appointments?patient=${p.patient_id}`}><Button size="sm">Book appointment</Button></Link>}
        {can('patients.register') && <Button size="sm" variant="secondary" onClick={() => { setError(null); setEdit({ ...p, ssn: '' }) }}>Edit details</Button>}
        {can('discharge.write', 'patients.register') && !admitted && <Button size="sm" variant="secondary" onClick={openAdmit}>Admit</Button>}
        {can('discharge.write') && admitted && <Button size="sm" variant="secondary" onClick={discharge}>Discharge</Button>}
        <Button size="sm" variant="secondary" onClick={() => openBlob(`/patients/${id}/card.pdf`)}>Print card</Button>
        {can('patients.export', 'patients.register') && <Button size="sm" variant="secondary" onClick={() => openBlob(`/patients/${id}/export.pdf`, `patient-${p.mrn}.pdf`)}>Export PDF</Button>}
        {can('patients.export') && <Button size="sm" variant="secondary" onClick={() => openBlob(`/compliance/fhir/patients/${id}?purpose=treatment`, `patient-${p.mrn}-fhir-r4.json`).catch((e) => setError(errorMessage(e)))}>Export FHIR</Button>}
      </div>
    </div>
    <div role="tablist" className="flex gap-1 border-b">
      {(['overview', ...(can('patients.view_clinical') ? ['clinical'] as const : []), 'history', ...(can('billing.manage', 'finance.view') ? ['billing'] as const : []), 'privacy'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
        className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === t ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600'}`}>{t === 'overview' ? 'Overview' : t === 'clinical' ? 'Clinical' : t === 'billing' ? 'Billing' : t === 'privacy' ? 'Privacy & consent' : 'Visits & appointments'}</button>)}
    </div>
    {tab === 'overview' && <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Contact">
        <dl className="grid grid-cols-[8rem_1fr] gap-y-1 text-sm">
          <dt className="text-slate-500">Phone</dt><dd>{p.phone ?? '—'}</dd><dt className="text-slate-500">Email</dt><dd>{p.email ?? '—'}</dd>
          <dt className="text-slate-500">Address</dt><dd>{[p.address_line1, p.address_line2, [p.city, p.state, p.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—'}</dd>
          <dt className="text-slate-500">SSN</dt><dd>{p.ssn_last4 ? `***-**-${p.ssn_last4}` : '—'}</dd>
          <dt className="text-slate-500">Portal account</dt><dd>{p.user_id ? 'Yes' : 'No'}</dd>
        </dl>
      </Card>
      {subList('allergies', p.PatientAllergies, (a) => <><span className={a.is_critical ? 'font-semibold text-red-700' : ''}>{a.is_critical && '⚠ '}{a.allergen}</span>{a.reaction && ` — ${a.reaction}`} {a.severity && <Badge tone={a.severity === 'mild' ? 'slate' : 'red'}>{a.severity}</Badge>}</>)}
      {subList('emergency-contacts', p.EmergencyContacts, (c) => <><b>{c.name}</b> ({c.relationship}) · {c.phone}{c.email ? ' · ' + c.email : ''}</>)}
      {subList('insurance', p.PatientInsurances, (i) => <><b>{i.provider_name}</b> {i.is_primary ? <Badge tone="blue">primary</Badge> : <Badge>secondary</Badge>}<div className="text-slate-600">Member ID {i.policy_number}{i.group_number ? ` · Group ${i.group_number}` : ''}{i.valid_until ? ` · valid until ${fmtDate(i.valid_until)}` : ''}</div></>)}
      {subList('family-history', p.FamilyMedicalHistories, (f) => <><b>{f.relationship}:</b> {f.condition_name}{f.notes ? ` — ${f.notes}` : ''}</>)}
    </div>}
    {tab === 'billing' && <BillingTab patientId={p.patient_id} />}
    {tab === 'privacy' && <div className="space-y-4">
      <ConsentPanel patientId={p.patient_id} canEdit={can('consent.manage')} />
      {can('audit.view') && <Card title="Who accessed this record" actions={<Button size="sm" variant="secondary" onClick={() => openBlob(`/compliance/patients/${id}/access-report?format=csv`, `access-report-${p.mrn}.csv`)}>Download access report</Button>}>
        <p className="text-sm text-slate-600">Every view, change, print and export of this patient's record in the last 12 months (HIPAA accounting of disclosures).</p></Card>}
    </div>}
    {tab === 'clinical' && <ClinicalTab patientId={p.patient_id} dob={p.date_of_birth} />}
    {tab === 'history' && <div className="space-y-4">
      <Card title="Visits (newest first)">
        <Table rows={hist.visits} rowKey={(v) => v.visit_id} empty="No visits yet" onRowClick={can('patients.view_clinical') ? (v) => navigate(`/visits/${v.visit_id}`) : undefined} columns={[
          { key: 't', header: 'Type', render: (v) => <Badge>{v.visit_type}</Badge> }, { key: 'd', header: 'Doctor', render: (v) => v.doctor?.full_name ?? '—' },
          { key: 'a', header: 'Admitted / started', render: (v) => fmtDateTime(v.admitted_at ?? v.created_at) }, { key: 'dc', header: 'Discharged', render: (v) => fmtDateTime(v.discharged_at) },
          { key: 'w', header: 'Ward', render: (v) => v.Ward ? `${v.Ward.name}${v.bed_number ? ' · bed ' + v.bed_number : ''}` : '—' }, { key: 'c', header: 'Reason', render: (v) => v.chief_complaint ?? '' },
          { key: 's', header: 'Status', render: (v) => v.status }]} />
      </Card>
      <Card title="Appointments">
        <Table rows={hist.appointments} rowKey={(a) => a.appointment_id} empty="No appointments" columns={[
          { key: 'w', header: 'When', render: (a) => fmtDateTime(a.appointment_at) }, { key: 'd', header: 'Doctor', render: (a) => a.doctor?.full_name },
          { key: 't', header: 'Type', render: (a) => a.is_walk_in ? 'Walk-in' : 'Scheduled' }, { key: 'r', header: 'Reason', render: (a) => a.reason ?? '' },
          { key: 's', header: 'Status', render: (a) => <Badge tone={a.status === 'cancelled' || a.status === 'no_show' ? 'red' : a.status === 'completed' ? 'green' : 'blue'}>{a.status.replace('_', ' ')}</Badge> }]} />
      </Card>
    </div>}

    <Modal open={!!sub} title={sub ? `${sub.row[SUB_PK[sub.kind]] ? 'Edit' : 'Add'} ${SUB_TITLES[sub.kind].toLowerCase()}` : ''} onClose={() => setSub(null)}>
      {sub && <form onSubmit={saveSub} className="space-y-3"><Alert>{error}</Alert>
        {SUB_FIELDS[sub.kind].map((f) => f.check
          ? <label key={f.k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!sub.row[f.k]} onChange={(e) => setSub({ ...sub, row: { ...sub.row, [f.k]: e.target.checked } })} /> {f.label}</label>
          : f.options ? <Select key={f.k} label={f.label} value={sub.row[f.k] ?? ''} onChange={(e) => setSub({ ...sub, row: { ...sub.row, [f.k]: e.target.value } })}><option value="">—</option>{f.options.map((o) => <option key={o}>{o}</option>)}</Select>
          : <Input key={f.k} label={f.label + (f.required ? ' *' : '')} type={f.type} value={sub.row[f.k] ?? ''} onChange={(e) => setSub({ ...sub, row: { ...sub.row, [f.k]: e.target.value } })} />)}
        <Button type="submit">Save</Button></form>}
    </Modal>
    <Modal open={!!edit} title="Edit patient details" onClose={() => setEdit(null)} wide>
      {edit && <form onSubmit={saveEdit} className="grid gap-3 sm:grid-cols-3"><div className="sm:col-span-3"><Alert>{error}</Alert></div>
        <div className="sm:col-span-2"><Input label="Full name" value={edit.full_name} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} /></div>
        <Input label="Date of birth" type="date" value={edit.date_of_birth} onChange={(e) => setEdit({ ...edit, date_of_birth: e.target.value })} />
        <Select label="Sex" value={edit.gender} onChange={(e) => setEdit({ ...edit, gender: e.target.value })}>{GENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select label="Blood group" value={edit.blood_group ?? ''} onChange={(e) => setEdit({ ...edit, blood_group: e.target.value })}><option value="">Unknown</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</Select>
        <Select label="Status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option><option value="deceased">Deceased</option></Select>
        <Input label="Phone" value={edit.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} />
        <Input label="Email" value={edit.email ?? ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} />
        <Input label="New SSN (leave blank to keep)" value={edit.ssn} onChange={(e) => setEdit({ ...edit, ssn: e.target.value })} />
        <div className="sm:col-span-2"><Input label="Address line 1" value={edit.address_line1 ?? ''} onChange={(e) => setEdit({ ...edit, address_line1: e.target.value })} /></div>
        <Input label="Address line 2" value={edit.address_line2 ?? ''} onChange={(e) => setEdit({ ...edit, address_line2: e.target.value })} />
        <Input label="City" value={edit.city ?? ''} onChange={(e) => setEdit({ ...edit, city: e.target.value })} />
        <Select label="State" value={edit.state ?? ''} onChange={(e) => setEdit({ ...edit, state: e.target.value })}><option value="">—</option>{US_STATES.map((s) => <option key={s}>{s}</option>)}</Select>
        <Input label="ZIP" value={edit.zip ?? ''} onChange={(e) => setEdit({ ...edit, zip: e.target.value })} />
        <div className="sm:col-span-3"><Button type="submit">Save</Button></div></form>}
    </Modal>
    <Modal open={photoOpen} title="Update photo" onClose={() => setPhotoOpen(false)}><Alert>{error}</Alert><WebcamCapture onCapture={savePhoto} /></Modal>
    <Modal open={!!admit} title="Admit patient" onClose={() => setAdmit(null)}>
      {admit && <form onSubmit={saveAdmit} className="space-y-3"><Alert>{error}</Alert>
        <Select label="Admission type" value={admit.visit_type} onChange={(e) => setAdmit({ ...admit, visit_type: e.target.value })}><option value="IPD">Inpatient (IPD)</option><option value="Emergency">Emergency</option></Select>
        <Select label="Attending doctor" value={admit.doctor_user_id} onChange={(e) => setAdmit({ ...admit, doctor_user_id: e.target.value })}><option value="">—</option>{doctors.map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}</option>)}</Select>
        <Select label="Ward" value={admit.ward_id} onChange={(e) => setAdmit({ ...admit, ward_id: e.target.value, bed_number: '' })}><option value="">—</option>{wards.map((w) => <option key={w.ward_id} value={w.ward_id}>{w.name} ({w.bed_count - w.occupied_beds.length} free)</option>)}</Select>
        {admit.ward_id && <Select label="Bed" value={admit.bed_number} onChange={(e) => setAdmit({ ...admit, bed_number: e.target.value })}><option value="">—</option>
          {(() => { const w = wards.find((x) => String(x.ward_id) === String(admit.ward_id)); return Array.from({ length: w?.bed_count ?? 0 }, (_, i) => String(i + 1)).filter((b) => !w.occupied_beds.includes(b)).map((b) => <option key={b}>{b}</option>) })()}</Select>}
        <Input label="Reason for admission" value={admit.chief_complaint} onChange={(e) => setAdmit({ ...admit, chief_complaint: e.target.value })} />
        <Button type="submit">Admit</Button></form>}
    </Modal>
  </div>
}
