import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { GENDERS } from '../../lib/constants'
import { Alert, Button, Input, Select } from '../../components/ui'
import AuthShell from '../auth/AuthShell'

/** F-025: patient portal self-registration — new patients, or existing patients linking by MRN. */
export default function PortalRegister() {
  const [mode, setMode] = useState<'new' | 'existing'>('new')
  const [f, setF] = useState({ email: '', password: '', full_name: '', date_of_birth: '', gender: '', phone: '', mrn: '', last_name: '' })
  const [terms, setTerms] = useState(false); const [error, setError] = useState<string | null>(null); const [done, setDone] = useState<string | null>(null)
  const [enabled, setEnabled] = useState(true)
  useEffect(() => { api.get('/portal/config').then((r) => setEnabled(r.data.self_registration_enabled)).catch(() => {}) }, [])
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null)
    try {
      const r = await api.post('/portal/register', { email: f.email, password: f.password, accept_terms: terms,
        ...(mode === 'new' ? { patient: { full_name: f.full_name, date_of_birth: f.date_of_birth, gender: f.gender, phone: f.phone || null } }
          : { existing: { mrn: f.mrn, date_of_birth: f.date_of_birth, last_name: f.last_name } }) })
      setDone(r.data.mrn)
    } catch (err) { setError(errorMessage(err)) }
  }
  if (!enabled) return <AuthShell title="Create a patient account"><Alert tone="amber">Online registration is turned off. Please register at the front desk.</Alert></AuthShell>
  return <AuthShell title="Create a patient account">
    {done ? <div className="space-y-3"><Alert tone="green">Your account is ready. Your medical record number is <b>{done}</b>.</Alert><Link to="/login"><Button className="w-full">Sign in</Button></Link></div>
      : <form onSubmit={submit} className="space-y-3">
        <div className="flex rounded-md border p-0.5 text-sm" role="radiogroup">
          {(['new', 'existing'] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
            className={`flex-1 rounded px-2 py-1 ${mode === m ? 'bg-brand-600 text-on-brand' : ''}`}>{m === 'new' ? "I'm a new patient" : 'I have an MRN'}</button>)}
        </div>
        <Alert>{error}</Alert>
        {mode === 'new' ? <>
          <Input label="Full legal name" value={f.full_name} onChange={set('full_name')} required />
          <Input label="Date of birth" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} required />
          <Select label="Sex" value={f.gender} onChange={set('gender')} required><option value="">Select</option>{GENDERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <Input label="Mobile phone (for reminders)" type="tel" value={f.phone} onChange={set('phone')} />
        </> : <>
          <Input label="Medical record number (MRN)" inputMode="numeric" value={f.mrn} onChange={set('mrn')} required />
          <Input label="Date of birth" type="date" value={f.date_of_birth} onChange={set('date_of_birth')} required />
          <Input label="Last name" value={f.last_name} onChange={set('last_name')} required />
        </>}
        <Input label="Email" type="email" autoComplete="email" value={f.email} onChange={set('email')} required />
        <Input label="Password" type="password" autoComplete="new-password" hint="At least 8 characters, including a letter, a number and a special character." value={f.password} onChange={set('password')} required />
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
          I have read the Notice of Privacy Practices and agree to use the patient portal.</label>
        <Button type="submit" className="w-full">Create account</Button>
      </form>}
    <Link to="/login" className="mt-4 block text-center text-sm text-brand-600 hover:underline">Already have an account? Sign in</Link>
  </AuthShell>
}
