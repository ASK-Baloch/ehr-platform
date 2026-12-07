import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { Alert, Button, Input, Select, Textarea, fmtDateTime } from '../../components/ui'

/** UC-12: pick tests from the catalog, set priority and instructions; duplicate orders need confirmation. */
export default function LabOrderForm({ visitId, onDone }: { visitId: number; onDone: () => void }) {
  const [tests, setTests] = useState<any[]>([]); const [q, setQ] = useState(''); const [picked, setPicked] = useState<number[]>([])
  const [priority, setPriority] = useState('routine'); const [instructions, setInstructions] = useState('')
  const [dups, setDups] = useState<any[] | null>(null); const [error, setError] = useState<string | null>(null)
  useEffect(() => { api.get('/lab/tests').then((r) => setTests(r.data)) }, [])
  const shown = tests.filter((t) => !q || t.test_name.toLowerCase().includes(q.toLowerCase()) || t.loinc_code === q)
  const toggle = (id: number) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])

  async function submit(e: FormEvent, confirm = false) {
    e.preventDefault(); setError(null)
    try { await api.post(`/lab/visits/${visitId}/orders`, { lab_test_ids: picked, priority, instructions: instructions || null, confirm_duplicate: confirm }); onDone() }
    catch (err: any) { if (err.response?.data?.details?.duplicates) setDups(err.response.data.details.duplicates); else setError(errorMessage(err)) }
  }
  return <form onSubmit={(e) => submit(e)} className="space-y-3">
    <Alert>{error}</Alert>
    {dups && <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
      <b>Possible duplicate order.</b> Already ordered recently:
      <ul className="list-disc pl-5">{dups.map((d) => <li key={d.lab_order_id}>{d.test_name} · {fmtDateTime(d.ordered_at)} · {d.status}</li>)}</ul>
      <div className="mt-2 flex gap-2"><Button type="button" size="sm" onClick={(e) => submit(e as any, true)}>Order anyway</Button><Button type="button" size="sm" variant="ghost" onClick={() => setDups(null)}>Review</Button></div>
    </div>}
    <Input label="Find a test (name or LOINC)" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="max-h-64 overflow-auto rounded-md border">
      {shown.map((t) => <label key={t.lab_test_id} className="flex cursor-pointer items-center gap-2 border-b px-3 py-1.5 text-sm last:border-0 hover:bg-slate-50">
        <input type="checkbox" checked={picked.includes(t.lab_test_id)} onChange={() => toggle(t.lab_test_id)} />
        <span className="flex-1">{t.test_name}{t.category === 'radiology' && <span className="text-slate-500"> (imaging)</span>}</span>
        <span className="font-mono text-xs text-slate-500">{t.loinc_code}</span></label>)}
    </div>
    <div className="grid grid-cols-3 gap-3">
      <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option></Select>
      <div className="col-span-2"><Textarea label="Instructions / clinical indication" rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} /></div>
    </div>
    <Button type="submit" disabled={!picked.length}>Order {picked.length || ''} test{picked.length === 1 ? '' : 's'}</Button>
  </form>
}
