import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useAppSelector } from '../../store'
import { Alert, Button, Card, Input, PageHeader, Select, Table, fmtDate } from '../../components/ui'
import { facilityToday } from '../../lib/facilityTime'

const today = () => facilityToday()
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** F-041: doctors (or admins for a doctor) publish availability blocks, optionally repeating on chosen weekdays. */
export default function Availability() {
  const user = useAppSelector((s) => s.auth.user)!; const isDoctor = user.role === 'doctor'
  const [doctors, setDoctors] = useState<any[]>([]); const [doctorId, setDoctorId] = useState(isDoctor ? String(user.user_id) : '')
  const [rows, setRows] = useState<any[]>([])
  const [f, setF] = useState({ from: today(), weeks: '4', days: [1, 2, 3, 4, 5] as number[], start_time: '09:00', end_time: '17:00', slot_minutes: '15' })
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const load = useCallback(async () => { if (doctorId) setRows((await api.get('/scheduling/availability', { params: { doctorId } })).data) }, [doctorId])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!isDoctor) api.get('/reference/doctors').then((r) => setDoctors(r.data)) }, [isDoctor])

  async function add() {
    const dates: string[] = []
    const start = new Date(f.from + 'T12:00:00')
    for (let i = 0; i < Number(f.weeks) * 7; i++) { const d = new Date(start); d.setDate(d.getDate() + i); if (f.days.includes(d.getDay())) dates.push(d.toLocaleDateString('en-CA')) }
    try { await api.post('/scheduling/availability', { doctor_user_id: isDoctor ? undefined : Number(doctorId), dates, start_time: f.start_time, end_time: f.end_time, slot_minutes: Number(f.slot_minutes) })
      setMsg({ tone: 'green', text: `Added ${dates.length} days.` }); load() } catch (e) { setMsg({ tone: 'red', text: errorMessage(e) }) }
  }
  return <div className="space-y-4">
    <PageHeader title="Doctor availability" subtitle="Hours patients can book" />
    <Alert tone={msg?.tone}>{msg?.text}</Alert>
    <Card title="Add hours">
      <div className="grid gap-3 sm:grid-cols-3">
        {!isDoctor && <Select label="Doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}><option value="">Select</option>{doctors.map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}</option>)}</Select>}
        <Input label="Starting" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Input label="For how many weeks" type="number" min={1} max={16} value={f.weeks} onChange={(e) => setF({ ...f, weeks: e.target.value })} />
        <Input label="From" type="time" value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} />
        <Input label="Until" type="time" value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value })} />
        <Select label="Slot length" value={f.slot_minutes} onChange={(e) => setF({ ...f, slot_minutes: e.target.value })}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</Select>
      </div>
      <fieldset className="mt-3"><legend className="mb-1 text-sm font-medium">Days</legend><div className="flex gap-2">{DAYS.map((d, i) => <label key={d} className="flex items-center gap-1 text-sm">
        <input type="checkbox" checked={f.days.includes(i)} onChange={(e) => setF({ ...f, days: e.target.checked ? [...f.days, i] : f.days.filter((x) => x !== i) })} />{d}</label>)}</div></fieldset>
      <Button className="mt-3" disabled={!doctorId} onClick={add}>Add hours</Button>
    </Card>
    {doctorId && <Card title="Upcoming hours">
      <Table rows={rows} rowKey={(r) => r.availability_id} empty="No hours set" columns={[
        { key: 'd', header: 'Date', render: (r) => fmtDate(r.available_date) }, { key: 'h', header: 'Hours', render: (r) => `${r.start_time.slice(0, 5)} – ${r.end_time.slice(0, 5)}` },
        { key: 's', header: 'Slot', render: (r) => `${r.slot_minutes} min` },
        { key: 'x', header: '', render: (r) => <Button size="sm" variant="ghost" onClick={async () => { await api.delete(`/scheduling/availability/${r.availability_id}`); load() }}>Remove</Button> }]} />
    </Card>}
  </div>
}
