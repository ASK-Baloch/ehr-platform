import { useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { Alert, Button, Card, PageHeader } from '../../components/ui'

export default function Roles() {
  const can = useCan()
  const [roles, setRoles] = useState<any[]>([]); const [perms, setPerms] = useState<{ code: string; description: string }[]>([])
  const [edits, setEdits] = useState<Record<number, Set<string>>>({})
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const load = () => api.get('/admin/roles').then((r) => {
    setRoles(r.data.roles); setPerms(r.data.permissions)
    setEdits(Object.fromEntries(r.data.roles.map((ro: any) => [ro.role_id, new Set(ro.Permissions.map((p: any) => p.code))])))
  })
  useEffect(() => { load() }, [])
  const editable = can('roles.manage')
  const toggle = (rid: number, code: string) => setEdits((e) => { const s = new Set(e[rid]); if (s.has(code)) s.delete(code); else s.add(code); return { ...e, [rid]: s } })
  const save = async (r: any) => {
    try { await api.put(`/admin/roles/${r.role_id}/permissions`, { permissions: [...edits[r.role_id]] }); setMsg({ tone: 'green', text: `${r.name} permissions saved.` }) }
    catch (e) { setMsg({ tone: 'red', text: errorMessage(e) }) }
  }
  return <div className="space-y-4">
    <PageHeader title="Roles & permissions" subtitle="What each of the 8 roles can do. Changes apply at each user's next sign-in." />
    <Alert tone={msg?.tone}>{msg?.text}</Alert>
    <Card>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table">
        <table className="min-w-full text-sm">
          <thead><tr className="border-b"><th className="px-2 py-2 text-start">Permission</th>
            {roles.map((r) => <th key={r.role_id} className="px-2 py-2 text-center text-xs font-semibold">{r.name}</th>)}</tr></thead>
          <tbody>
            {perms.map((p) => <tr key={p.code} className="border-b border-slate-100">
              <td className="px-2 py-1.5"><div className="font-mono text-xs">{p.code}</div><div className="text-xs text-slate-500">{p.description}</div></td>
              {roles.map((r) => <td key={r.role_id} className="text-center">
                <input type="checkbox" aria-label={`${r.name}: ${p.code}`} checked={edits[r.role_id]?.has(p.code) ?? false}
                  disabled={!editable || r.code === 'super_admin'} onChange={() => toggle(r.role_id, p.code)} /></td>)}
            </tr>)}
          </tbody>
          {editable && <tfoot><tr><td />{roles.map((r) => <td key={r.role_id} className="px-1 py-2 text-center">{r.code !== 'super_admin' && <Button size="sm" variant="secondary" onClick={() => save(r)}>Save</Button>}</td>)}</tr></tfoot>}
        </table>
      </div>
    </Card>
  </div>
}
