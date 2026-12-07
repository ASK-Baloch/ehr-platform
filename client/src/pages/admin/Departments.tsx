import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Textarea } from '../../components/ui'

export default function Departments() {
  const [rows, setRows] = useState<any[]>([])
  const [dept, setDept] = useState<any | null>(null); const [ward, setWard] = useState<any | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = () => api.get('/admin/departments').then((r) => setRows(r.data))
  useEffect(() => { load() }, [])

  async function saveDept(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { const body = { name: dept.name, description: dept.description || null, status: dept.status };
      if (dept.department_id) await api.put(`/admin/departments/${dept.department_id}`, body); else await api.post('/admin/departments', body)
      setDept(null); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function saveWard(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { const body = { department_id: Number(ward.department_id), name: ward.name, ward_type: ward.ward_type || null, bed_count: Number(ward.bed_count || 0), status: ward.status }
      if (ward.ward_id) await api.put(`/admin/wards/${ward.ward_id}`, body); else await api.post('/admin/wards', body)
      setWard(null); load() } catch (err) { setError(errorMessage(err)) }
  }
  return <div className="space-y-4">
    <PageHeader title="Departments & wards" actions={<Button onClick={() => { setError(null); setDept({ name: '', description: '', status: 'active' }) }}>Add department</Button>} />
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((d) => <Card key={d.department_id} title={<span className="flex items-center gap-2">{d.name}{d.status !== 'active' && <Badge>inactive</Badge>}</span>}
        actions={<><Button size="sm" variant="ghost" onClick={() => { setError(null); setDept({ ...d }) }}>Edit</Button>
          <Button size="sm" variant="secondary" onClick={() => { setError(null); setWard({ department_id: d.department_id, name: '', ward_type: '', bed_count: 0, status: 'active' }) }}>Add ward</Button></>}>
        <p className="mb-2 text-sm text-slate-600">{d.description || 'No description'} · {d.staff_count} staff</p>
        {d.Wards?.length ? <ul className="space-y-1 text-sm">{d.Wards.map((w: any) => <li key={w.ward_id} className="flex justify-between rounded bg-slate-50 px-2 py-1">
          <button className="text-start hover:underline" onClick={() => { setError(null); setWard({ ...w }) }}>{w.name}{w.ward_type ? ` (${w.ward_type})` : ''}</button><span className="text-slate-500">{w.bed_count} beds</span></li>)}</ul>
          : <p className="text-xs text-slate-400">No wards</p>}
      </Card>)}
    </div>
    <Modal open={!!dept} title={dept?.department_id ? 'Edit department' : 'Add department'} onClose={() => setDept(null)}>
      {dept && <form onSubmit={saveDept} className="space-y-4"><Alert>{error}</Alert>
        <Input label="Name" value={dept.name} onChange={(e) => setDept({ ...dept, name: e.target.value })} required />
        <Textarea label="Description" value={dept.description ?? ''} onChange={(e) => setDept({ ...dept, description: e.target.value })} />
        <Select label="Status" value={dept.status} onChange={(e) => setDept({ ...dept, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select>
        <Button type="submit">Save</Button></form>}
    </Modal>
    <Modal open={!!ward} title={ward?.ward_id ? 'Edit ward' : 'Add ward'} onClose={() => setWard(null)}>
      {ward && <form onSubmit={saveWard} className="space-y-4"><Alert>{error}</Alert>
        <Input label="Ward name" value={ward.name} onChange={(e) => setWard({ ...ward, name: e.target.value })} required />
        <Select label="Type" value={ward.ward_type ?? ''} onChange={(e) => setWard({ ...ward, ward_type: e.target.value })}>
          <option value="">General</option>{['ICU', 'Pediatric', 'Maternity', 'Emergency', 'Surgical', 'Isolation'].map((x) => <option key={x}>{x}</option>)}</Select>
        <Input label="Beds" type="number" min={0} value={ward.bed_count} onChange={(e) => setWard({ ...ward, bed_count: e.target.value })} />
        <Select label="Status" value={ward.status} onChange={(e) => setWard({ ...ward, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select>
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}
