import { useEffect, useState } from 'react'
import { api } from '../lib/api'

export interface PatientLite { patient_id: number; mrn: string; full_name: string; date_of_birth: string; phone?: string }

/** Search-as-you-type patient selector (MRN, name or phone — F-020). */
export default function PatientPicker({ value, onChange, label = 'Patient' }: { value: PatientLite | null; onChange: (p: PatientLite | null) => void; label?: string }) {
  const [q, setQ] = useState(''); const [rows, setRows] = useState<PatientLite[]>([]); const [open, setOpen] = useState(false)
  useEffect(() => {
    if (q.trim().length < 2) { setRows([]); return }
    const t = setTimeout(() => api.get('/patients', { params: { q, pageSize: 8 } }).then((r) => { setRows(r.data.rows); setOpen(true) }), 250)
    return () => clearTimeout(t)
  }, [q])
  if (value) return <div className="space-y-1"><span className="block text-sm font-medium text-slate-700">{label}</span>
    <div className="flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-sm">
      <span><b>{value.full_name}</b> · MRN {value.mrn} · DOB {value.date_of_birth}</span>
      <button type="button" className="text-brand-600" onClick={() => onChange(null)}>Change</button></div></div>
  return <div className="relative space-y-1">
    <label className="block text-sm font-medium text-slate-700" htmlFor="pp">{label}</label>
    <input id="pp" role="combobox" aria-expanded={open} autoComplete="off" placeholder="Search by MRN, name or phone" value={q} onChange={(e) => setQ(e.target.value)}
      className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm" onFocus={() => rows.length && setOpen(true)} />
    {open && rows.length > 0 && <ul role="listbox" className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-surface shadow-lg">
      {rows.map((p) => <li key={p.patient_id}><button type="button" className="block w-full px-3 py-2 text-start text-sm hover:bg-slate-50" onClick={() => { onChange(p); setOpen(false); setQ('') }}>
        <b>{p.full_name}</b> <span className="text-slate-500">· MRN {p.mrn} · DOB {p.date_of_birth}{p.phone ? ' · ' + p.phone : ''}</span></button></li>)}
    </ul>}
  </div>
}
