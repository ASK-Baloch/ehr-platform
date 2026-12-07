import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Pager, Select, Table, fmtDateTime } from '../../components/ui'

interface Role { role_id: number; code: string; name: string }
interface Dept { department_id: number; name: string }
const empty = { username: '', email: '', full_name: '', phone: '', role_id: '', department_id: '', npi: '', license_number: '', specialty: '', password: '', status: 'active' }

export default function Users() {
  const [rows, setRows] = useState<any[]>([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1)
  const [q, setQ] = useState(''); const [roleFilter, setRoleFilter] = useState('')
  const [roles, setRoles] = useState<Role[]>([]); const [depts, setDepts] = useState<Dept[]>([])
  const [editing, setEditing] = useState<any | null>(null)
  const [form, setForm] = useState<Record<string, string>>(empty)
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await api.get('/admin/users', { params: { q, role: roleFilter || undefined, page } })
    setRows(r.data.rows); setTotal(r.data.total)
  }, [q, roleFilter, page])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    api.get('/admin/roles').then((r) => setRoles(r.data.roles))
    api.get('/admin/departments').then((r) => setDepts(r.data))
  }, [])

  const open = (u?: any) => {
    setError(null)
    setEditing(u ?? {})
    setForm(u ? { ...empty, ...Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v == null ? '' : String(v)])), password: '' } : empty)
  }
  const set = (k: string) => (e: any) => setForm({ ...form, [k]: e.target.value })
  const isDoctor = roles.find((r) => String(r.role_id) === form.role_id)?.code === 'doctor'

  async function save(e: FormEvent) {
    e.preventDefault(); setError(null)
    const body: any = { ...form, role_id: Number(form.role_id), department_id: form.department_id ? Number(form.department_id) : null }
    if (!body.password) delete body.password
    for (const k of ['phone', 'npi', 'license_number', 'specialty']) if (!body[k]) body[k] = null
    try {
      if (editing?.user_id) await api.put(`/admin/users/${editing.user_id}`, body); else await api.post('/admin/users', body)
      setEditing(null); setNotice(editing?.user_id ? 'User updated.' : 'User created.'); load()
    } catch (err) { setError(errorMessage(err)) }
  }
  const action = async (u: any, path: string, msg: string) => { await api.post(`/admin/users/${u.user_id}/${path}`); setNotice(msg); load() }

  return <div className="space-y-4">
    <PageHeader title="Staff & users" subtitle="Create accounts, assign roles and departments" actions={<Button onClick={() => open()}>Add user</Button>} />
    <Alert tone="green">{notice}</Alert>
    <Card>
      <div className="mb-3 flex flex-wrap gap-3">
        <div className="w-64"><Input label="Search" placeholder="Name, email or username" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /></div>
        <div className="w-48"><Select label="Role" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1) }}>
          <option value="">All roles</option>{roles.map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}</Select></div>
      </div>
      <Table rows={rows} rowKey={(r) => r.user_id} columns={[
        { key: 'full_name', header: 'Name', render: (u) => <div><div className="font-medium">{u.full_name}</div><div className="text-xs text-slate-500">{u.username} · {u.email}</div></div> },
        { key: 'role', header: 'Role', render: (u) => u.Role?.name },
        { key: 'dept', header: 'Department', render: (u) => u.Department?.name ?? '—' },
        { key: 'status', header: 'Status', render: (u) => <div className="flex flex-wrap gap-1">
          <Badge tone={u.status === 'active' ? 'green' : 'slate'}>{u.status}</Badge>
          {u.locked_until && new Date(u.locked_until) > new Date() && <Badge tone="red">locked</Badge>}
          {u.mfa_enabled && <Badge tone="blue">2FA</Badge>}</div> },
        { key: 'last', header: 'Last sign-in', render: (u) => fmtDateTime(u.last_login_at) },
        { key: 'a', header: '', render: (u) => <div className="flex gap-1">
          <Button size="sm" variant="secondary" onClick={() => open(u)}>Edit</Button>
          {u.locked_until && new Date(u.locked_until) > new Date() && <Button size="sm" variant="secondary" onClick={() => action(u, 'unlock', 'Account unlocked.')}>Unlock</Button>}
          {u.mfa_enabled && <Button size="sm" variant="ghost" onClick={() => action(u, 'reset-mfa', 'Two-factor reset.')}>Reset 2FA</Button>}</div> },
      ]} />
      <Pager page={page} pageSize={25} total={total} onPage={setPage} />
    </Card>
    <Modal open={!!editing} title={editing?.user_id ? 'Edit user' : 'Add user'} onClose={() => setEditing(null)} wide>
      <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><Alert>{error}</Alert></div>
        <Input label="Full name" value={form.full_name} onChange={set('full_name')} required />
        <Input label="Username" value={form.username} onChange={set('username')} required />
        <Input label="Email" type="email" value={form.email} onChange={set('email')} required />
        <Input label="Phone" value={form.phone} onChange={set('phone')} />
        <Select label="Role" value={form.role_id} onChange={set('role_id')} required>
          <option value="">Select a role</option>{roles.map((r) => <option key={r.role_id} value={r.role_id}>{r.name}</option>)}</Select>
        <Select label="Department" value={form.department_id} onChange={set('department_id')}>
          <option value="">None</option>{depts.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}</Select>
        {isDoctor && <><Input label="NPI (10 digits)" value={form.npi} onChange={set('npi')} /><Input label="Specialty" value={form.specialty} onChange={set('specialty')} />
          <Input label="License number" value={form.license_number} onChange={set('license_number')} /></>}
        <Input label={editing?.user_id ? 'New password (leave blank to keep)' : 'Temporary password'} type="password" autoComplete="new-password" value={form.password} onChange={set('password')}
          hint="At least 8 characters, including a letter, a number and a special character." required={!editing?.user_id} />
        {editing?.user_id && <Select label="Status" value={form.status} onChange={set('status')}><option value="active">Active</option><option value="inactive">Inactive</option></Select>}
        <div className="flex gap-2 sm:col-span-2"><Button type="submit">Save</Button><Button type="button" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button></div>
      </form>
    </Modal>
  </div>
}
