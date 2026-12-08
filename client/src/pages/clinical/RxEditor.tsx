import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { Alert, Badge, Button, Input, Textarea } from '../../components/ui'

/** UC-11: prescription editor with live allergy / interaction / duplicate / age checks (F-029–F-031, F-039) and e-signature (F-040). */
type Item = { medicine: any; dosage: string; frequency: string; duration: string; quantity: string; instructions: string }
const FREQS = ['once daily', 'twice daily (BID)', 'three times daily (TID)', 'four times daily (QID)', 'every 4-6 hours as needed (PRN)', 'at bedtime (QHS)', 'once weekly']
export const SEV_TONE: Record<string, 'red' | 'amber' | 'blue' | 'slate'> = { critical: 'red', major: 'amber', moderate: 'blue', info: 'slate' }

export default function RxEditor({ visitId, onDone }: { visitId: number; onDone: () => void }) {
  const [q, setQ] = useState(''); const [results, setResults] = useState<any[]>([])
  const [items, setItems] = useState<Item[]>([]); const [warnings, setWarnings] = useState<any[]>([])
  const [override, setOverride] = useState(''); const [sign, setSign] = useState(true); const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (q.trim().length < 2) { setResults([]); return }
    const t = setTimeout(() => api.get('/clinical/medicines', { params: { q } }).then((r) => setResults(r.data)), 250)
    return () => clearTimeout(t)
  }, [q])
  const ids = items.map((i) => i.medicine.medicine_id).join(',')
  useEffect(() => {
    if (!ids) { setWarnings([]); return }
    api.post(`/clinical/visits/${visitId}/prescriptions/check`, { medicine_ids: ids.split(',').map(Number) }).then((r) => setWarnings(r.data)).catch(() => {})
  }, [ids, visitId])

  const hasCritical = warnings.some((w) => w.severity === 'critical')
  const upd = (i: number, patch: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  function add(m: any) {
    if (items.some((i) => i.medicine.medicine_id === m.medicine_id)) return
    setItems([...items, { medicine: m, dosage: m.default_dosage ?? '', frequency: m.default_frequency ?? '', duration: '', quantity: '', instructions: '' }]); setQ(''); setResults([])
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(null); setBusy(true)
    try {
      await api.post(`/clinical/visits/${visitId}/prescriptions`, { sign, signature_password: sign ? password : undefined, override_reason: override || null,
        items: items.map((i) => ({ medicine_id: i.medicine.medicine_id, dosage: i.dosage, frequency: i.frequency, duration: i.duration || null, quantity: i.quantity || null, instructions: i.instructions || null })) })
      onDone()
    } catch (err: any) {
      if (err.response?.data?.details?.warnings) setWarnings(err.response.data.details.warnings)
      setError(errorMessage(err))
    } finally { setBusy(false) }
  }

  return <form onSubmit={submit} className="space-y-4">
    <Alert>{error}</Alert>
    <div className="relative">
      <Input label="Add medicine (name, brand, RxNorm code or barcode)" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. amoxicillin" />
      {results.length > 0 && <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-md border bg-surface shadow-lg">
        {results.map((m) => <li key={m.medicine_id}><button type="button" onClick={() => add(m)} className="w-full px-3 py-2 text-start text-sm hover:bg-slate-50">
          <b>{m.generic_name}</b> {m.strength} {m.dosage_form}{m.brand_name && <span className="text-slate-500"> · {m.brand_name}</span>}
          {m.is_controlled && <Badge tone="amber">controlled</Badge>}</button></li>)}</ul>}
    </div>
    {items.length === 0 && <p className="text-sm text-slate-500">No medicines added yet.</p>}
    {items.map((it, i) => <div key={it.medicine.medicine_id} className="rounded-md border p-3">
      <div className="mb-2 flex items-center justify-between"><b className="text-sm">{it.medicine.generic_name} {it.medicine.strength} {it.medicine.dosage_form}</b>
        <Button type="button" size="sm" variant="ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove</Button></div>
      <div className="grid gap-2 sm:grid-cols-4">
        <Input label="Dose *" value={it.dosage} onChange={(e) => upd(i, { dosage: e.target.value })} placeholder="500 mg" required />
        <div><Input label="Frequency *" list="rx-freqs" value={it.frequency} onChange={(e) => upd(i, { frequency: e.target.value })} required /></div>
        <Input label="Duration" value={it.duration} onChange={(e) => upd(i, { duration: e.target.value })} placeholder="7 days" />
        <Input label="Quantity" type="number" min={1} value={it.quantity} onChange={(e) => upd(i, { quantity: e.target.value })} />
        <div className="sm:col-span-4"><Input label="Instructions (sig)" value={it.instructions} onChange={(e) => upd(i, { instructions: e.target.value })} placeholder="Take with food" /></div>
      </div>
    </div>)}
    <datalist id="rx-freqs">{FREQS.map((f) => <option key={f} value={f} />)}</datalist>
    {warnings.length > 0 && <div role="alert" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3">
      <div className="text-sm font-semibold">Safety checks</div>
      {warnings.map((w, i) => <div key={i} className="flex items-start gap-2 text-sm"><Badge tone={SEV_TONE[w.severity]}>{w.severity}</Badge><span>{w.message}</span></div>)}
    </div>}
    {hasCritical && <Textarea label="Override reason (required to prescribe despite a critical warning)" value={override} onChange={(e) => setOverride(e.target.value)} rows={2} />}
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} /> Sign electronically now</label>
    {sign && <Input label="Your password (e-signature)" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
    <Button type="submit" disabled={busy || !items.length || (hasCritical && !override.trim())}>{sign ? 'Sign prescription' : 'Save draft'}</Button>
  </form>
}
