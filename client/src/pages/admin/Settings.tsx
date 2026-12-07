import { useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { Alert, Button, Card, PageHeader } from '../../components/ui'

export default function Settings() {
  const [rows, setRows] = useState<any[]>([]); const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const load = () => api.get('/admin/settings').then((r) => { setRows(r.data); setDraft(Object.fromEntries(r.data.map((s: any) => [s.key, Array.isArray(s.value) ? s.value.join(', ') : String(s.value)]))) })
  useEffect(() => { load() }, [])
  async function save(s: any) {
    let value: any = draft[s.key]
    if (Array.isArray(s.value)) value = value.split(',').map((x: string) => x.trim()).filter(Boolean)
    else if (typeof s.value === 'number') value = Number(value)
    else if (typeof s.value === 'boolean') value = value === 'true'
    try { await api.put(`/admin/settings/${s.key}`, { value }); setMsg({ tone: 'green', text: `Saved ${s.key}` }); load() } catch (e) { setMsg({ tone: 'red', text: errorMessage(e) }) }
  }
  return <div className="max-w-4xl space-y-4">
    <PageHeader title="System settings" subtitle="Facility details, security policy, billing and retention" />
    <Alert tone={msg?.tone}>{msg?.text}</Alert>
    <Card>
      <ul className="divide-y">
        {rows.map((s) => <li key={s.key} className="grid items-center gap-3 py-3 sm:grid-cols-[1fr_16rem_auto]">
          <div><div className="font-mono text-xs">{s.key}</div><div className="text-sm text-slate-600">{s.description}</div></div>
          {typeof s.value === 'boolean'
            ? <select aria-label={s.key} className="rounded border px-2 py-1.5 text-sm" value={draft[s.key]} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })}><option value="true">Yes</option><option value="false">No</option></select>
            : <input aria-label={s.key} className="rounded border px-2 py-1.5 text-sm" value={draft[s.key] ?? ''} onChange={(e) => setDraft({ ...draft, [s.key]: e.target.value })} />}
          <Button size="sm" variant="secondary" onClick={() => save(s)}>Save</Button>
        </li>)}
      </ul>
    </Card>
  </div>
}
