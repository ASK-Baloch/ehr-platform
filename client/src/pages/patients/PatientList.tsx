import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useCan } from '../../store'
import { Badge, Button, Card, Input, PageHeader, Pager, Select, Table, fmtDate } from '../../components/ui'

export default function PatientList() {
  const can = useCan(); const navigate = useNavigate()
  const [q, setQ] = useState(''); const [cat, setCat] = useState(''); const [page, setPage] = useState(1)
  const [rows, setRows] = useState<any[]>([]); const [total, setTotal] = useState(0)
  const load = useCallback(async () => {
    const r = await api.get('/patients', { params: { q: q || undefined, category: cat || undefined, page } })
    setRows(r.data.rows); setTotal(r.data.total)
  }, [q, cat, page])
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t) }, [load])
  return <div className="space-y-4">
    <PageHeader title="Patients" subtitle="Search by MRN, name or phone" actions={can('patients.register') && <Link to="/patients/new"><Button>Register patient</Button></Link>} />
    <Card>
      <div className="mb-3 flex flex-wrap gap-3">
        <div className="w-80"><Input label="Search" autoFocus placeholder="MRN, name or phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /></div>
        <div className="w-40"><Select label="Category" value={cat} onChange={(e) => { setCat(e.target.value); setPage(1) }}><option value="">All</option><option>OPD</option><option>IPD</option><option>Emergency</option></Select></div>
      </div>
      <Table rows={rows} rowKey={(r) => r.patient_id} onRowClick={(r) => navigate(`/patients/${r.patient_id}`)} empty={q ? 'No patients match this search' : 'No patients yet'} columns={[
        { key: 'mrn', header: 'MRN', render: (r) => <span className="font-mono">{r.mrn}</span> },
        { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.full_name}</span> },
        { key: 'dob', header: 'Date of birth', render: (r) => fmtDate(r.date_of_birth) },
        { key: 'gender', header: 'Sex', render: (r) => r.gender },
        { key: 'phone', header: 'Phone', render: (r) => r.phone ?? '—' },
        { key: 'cat', header: 'Category', render: (r) => <Badge tone={r.category === 'Emergency' ? 'red' : r.category === 'IPD' ? 'amber' : 'slate'}>{r.category}</Badge> },
        { key: 'alg', header: 'Critical allergies', render: (r) => r.PatientAllergies?.length ? <Badge tone="red">⚠ {r.PatientAllergies.map((a: any) => a.allergen).join(', ')}</Badge> : '' },
      ]} />
      <Pager page={page} pageSize={25} total={total} onPage={setPage} />
    </Card>
  </div>
}
