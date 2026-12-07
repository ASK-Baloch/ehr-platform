import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { BLOOD_GROUPS, GENDERS, SEVERITIES, US_STATES } from '../../lib/constants'
import { Alert, Button, Card, Input, PageHeader, Select } from '../../components/ui'
import WebcamCapture from '../../components/WebcamCapture'

type Row = Record<string, any>
const blank = { full_name: '', date_of_birth: '', gender: '', blood_group: '', phone: '', email: '', address_line1: '', address_line2: '', city: '', state: '', zip: '', ssn: '', category: 'OPD' }

function Repeater({ title, rows, setRows, fields, empty }: { title: string; rows: Row[]; setRows: (r: Row[]) => void; empty: Row; fields: { k: string; label: string; type?: string; options?: string[]; check?: boolean }[] }) {
  return <Card title={title} actions={<Button type="button" size="sm" variant="secondary" onClick={() => setRows([...rows, { ...empty }])}>Add</Button>}>
    {rows.length === 0 && <p className="text-sm text-slate-500">None added.</p>}
    <div className="space-y-3">{rows.map((r, i) => <div key={i} className="grid items-end gap-3 rounded-md bg-slate-50 p-3 sm:grid-cols-4">
      {fields.map((f) => f.check
        ? <label key={f.k} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!r[f.k]} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, [f.k]: e.target.checked } : x))} /> {f.label}</label>
        : f.options ? <Select key={f.k} label={f.label} value={r[f.k] ?? ''} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, [f.k]: e.target.value } : x))}><option value="">—</option>{f.options.map((o) => <option key={o}>{o}</option>)}</Select>
        : <Input key={f.k} label={f.label} type={f.type} value={r[f.k] ?? ''} onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, [f.k]: e.target.value } : x))} />)}
      <Button type="button" size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</Button>
    </div>)}</div>
  </Card>
}

export default function RegisterPatient() {
  const navigate = useNavigate()
  const [f, setF] = useState<Row>(blank)
  const [contacts, setContacts] = useState<Row[]>([]); const [insurance, setInsurance] = useState<Row[]>([])
  const [allergies, setAllergies] = useState<Row[]>([]); const [family, setFamily] = useState<Row[]>([])
  const [photo, setPhoto] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null); const [dups, setDups] = useState<any[] | null>(null); const [busy, setBusy] = useState(false)
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const clean = (r: Row) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v != null))

  async function submit(e: FormEvent | null, confirm = false) {
    e?.preventDefault(); setError(null); setBusy(true)
    try {
      const r = await api.post('/patients', { ...clean(f), emergency_contacts: contacts.map(clean), insurance: insurance.map(clean), allergies: allergies.map(clean), family_history: family.map(clean), confirm_duplicate: confirm })
      if (photo) await api.post(`/patients/${r.data.patient_id}/photo`, { dataUrl: photo }).catch(() => {})
      navigate(`/patients/${r.data.patient_id}?registered=1`)
    } catch (err: any) {
      if (err?.response?.status === 409 && err.response.data?.details?.duplicates) setDups(err.response.data.details.duplicates)
      else setError(errorMessage(err))
    } finally { setBusy(false) }
  }

  return <form onSubmit={submit} className="max-w-5xl space-y-4" noValidate>
    <PageHeader title="Register patient" subtitle="A unique 8-digit MRN is assigned when you save" />
    <Alert>{error}</Alert>
    {dups && <Alert tone="amber"><p className="font-medium">Possible duplicate patient:</p>
      <ul className="my-2 list-disc ps-5">{dups.map((d) => <li key={d.patient_id}><a className="underline" href={`/patients/${d.patient_id}`} target="_blank">{d.full_name}</a> · MRN {d.mrn} · DOB {d.date_of_birth}{d.phone ? ' · ' + d.phone : ''}</li>)}</ul>
      <div className="flex gap-2"><Button type="button" size="sm" onClick={() => submit(null, true)}>Not the same person, register anyway</Button><Button type="button" size="sm" variant="secondary" onClick={() => setDups(null)}>Go back</Button></div></Alert>}
    <Card title="Demographics">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-2"><Input label="Full legal name *" value={f.full_name} onChange={set('full_name')} required /></div>
        <Input label="Date of birth *" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} required />
        <Select label="Sex *" value={f.gender} onChange={set('gender')} required><option value="">Select</option>{GENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Select label="Blood group" value={f.blood_group} onChange={set('blood_group')}><option value="">Unknown</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}</Select>
        <Select label="Category" value={f.category} onChange={set('category')}><option>OPD</option><option>IPD</option><option>Emergency</option></Select>
        <Input label="SSN (optional)" value={f.ssn} onChange={set('ssn')} placeholder="123-45-6789" hint="Stored encrypted; only the last 4 digits are shown" />
        <div className="sm:col-span-2"><span className="mb-1 block text-sm font-medium text-slate-700">Photo</span>
          <div className="flex items-start gap-4">{photo && <img src={photo} alt="Patient photo preview" className="h-24 w-24 rounded object-cover" />}<WebcamCapture onCapture={setPhoto} /></div></div>
      </div>
    </Card>
    <Card title="Contact information">
      <div className="grid gap-4 sm:grid-cols-3">
        <Input label="Phone" type="tel" value={f.phone} onChange={set('phone')} />
        <Input label="Email" type="email" value={f.email} onChange={set('email')} />
        <div />
        <div className="sm:col-span-2"><Input label="Address line 1" value={f.address_line1} onChange={set('address_line1')} /></div>
        <Input label="Address line 2" value={f.address_line2} onChange={set('address_line2')} />
        <Input label="City" value={f.city} onChange={set('city')} />
        <Select label="State" value={f.state} onChange={set('state')}><option value="">—</option>{US_STATES.map((s) => <option key={s}>{s}</option>)}</Select>
        <Input label="ZIP" value={f.zip} onChange={set('zip')} />
      </div>
    </Card>
    <Repeater title="Emergency contacts" rows={contacts} setRows={setContacts} empty={{ name: '', relationship: '', phone: '' }}
      fields={[{ k: 'name', label: 'Name' }, { k: 'relationship', label: 'Relationship' }, { k: 'phone', label: 'Phone', type: 'tel' }]} />
    <Repeater title="Insurance" rows={insurance} setRows={setInsurance} empty={{ provider_name: '', policy_number: '', is_primary: true }}
      fields={[{ k: 'provider_name', label: 'Insurance company' }, { k: 'policy_number', label: 'Member ID / policy #' }, { k: 'group_number', label: 'Group #' },
        { k: 'payer_id', label: 'Payer ID' }, { k: 'subscriber_name', label: 'Subscriber name' }, { k: 'subscriber_relationship', label: 'Relationship', options: ['self', 'spouse', 'child', 'other'] },
        { k: 'valid_until', label: 'Valid until', type: 'date' }, { k: 'is_primary', label: 'Primary', check: true }]} />
    <Repeater title="Allergies" rows={allergies} setRows={setAllergies} empty={{ allergen: '', is_critical: false }}
      fields={[{ k: 'allergen', label: 'Allergen' }, { k: 'reaction', label: 'Reaction' }, { k: 'severity', label: 'Severity', options: SEVERITIES }, { k: 'is_critical', label: 'Critical', check: true }]} />
    <Repeater title="Family medical history" rows={family} setRows={setFamily} empty={{ relationship: '', condition_name: '' }}
      fields={[{ k: 'relationship', label: 'Relative' }, { k: 'condition_name', label: 'Condition' }, { k: 'notes', label: 'Notes' }]} />
    <div className="flex gap-2"><Button type="submit" disabled={busy}>Register patient</Button><Button type="button" variant="secondary" onClick={() => navigate(-1)}>Cancel</Button></div>
  </form>
}
