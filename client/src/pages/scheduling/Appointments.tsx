import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { useAppSelector, useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Table } from '../../components/ui'
import BookingModal from '../../components/BookingModal'
import PatientPicker, { type PatientLite } from '../../components/PatientPicker'
import WeekCalendar, { addDays, weekStart } from '../../components/WeekCalendar'
import { facilityToday, fmtTime } from '../../lib/facilityTime'

const today = () => facilityToday()
const time = (iso: string) => fmtTime(iso)
const TONE: Record<string, 'blue' | 'green' | 'red' | 'amber' | 'slate'> = { scheduled: 'blue', checked_in: 'amber', in_progress: 'amber', completed: 'green', cancelled: 'slate', no_show: 'red' }

export default function Appointments() {
  const can = useCan(); const user = useAppSelector((s) => s.auth.user)!; const [params] = useSearchParams()
  const [date, setDate] = useState(today()); const [view, setView] = useState<'day' | 'week'>(() => (localStorage.getItem('apptView') === 'week' ? 'week' : 'day')); const [doctorId, setDoctorId] = useState(user.role === 'doctor' ? String(user.user_id) : '')
  const [doctors, setDoctors] = useState<any[]>([]); const [rows, setRows] = useState<any[]>([])
  const [booking, setBooking] = useState(false); const [preset, setPreset] = useState<PatientLite | null>(null); const [resched, setResched] = useState<any | null>(null)
  const [walkIn, setWalkIn] = useState(false); const [wiPatient, setWiPatient] = useState<PatientLite | null>(null); const [wiDoctor, setWiDoctor] = useState(''); const [wiTriage, setWiTriage] = useState('routine')
  const [report, setReport] = useState<any | null>(null)
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    const params = view === 'week' ? { from: weekStart(date), to: addDays(weekStart(date), 6) } : { date }
    const r = await api.get('/scheduling/appointments', { params: { ...params, doctorId: doctorId || undefined } }); setRows(r.data)
  }, [date, doctorId, view])
  const switchView = (v: 'day' | 'week') => { setView(v); localStorage.setItem('apptView', v) }
  const step = view === 'week' ? 7 : 1
  useEffect(() => { load() }, [load])
  useEffect(() => { api.get('/reference/doctors').then((r) => setDoctors(r.data)) }, [])
  useEffect(() => {
    const pid = params.get('patient')
    if (pid) api.get(`/patients/${pid}`).then((r) => { setPreset(r.data); setBooking(true) })
  }, [params])

  const act = async (a: any, path: string, body: any = {}, msg = 'Updated.') => {
    setError(null)
    try { await api.post(`/scheduling/appointments/${a.appointment_id}/${path}`, body); setNotice(msg); load() } catch (e) { setError(errorMessage(e)) }
  }
  async function saveWalkIn() {
    setError(null)
    try { const r = await api.post('/scheduling/appointments/walk-in', { patient_id: wiPatient!.patient_id, doctor_user_id: Number(wiDoctor), triage_priority: wiTriage }); setWalkIn(false); setWiPatient(null); setWiTriage('routine'); setNotice(`Walk-in added to the queue as #${r.data.queue_number}.`); load() }
    catch (e) { setError(errorMessage(e)) }
  }
  const openReport = async () => setReport((await api.get('/scheduling/reports/daily', { params: { date } })).data)
  const downloadCsv = async () => { const r = await api.get('/scheduling/reports/daily', { params: { date, format: 'csv' }, responseType: 'blob' }); const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `appointments-${date}.csv`; a.click() }

  return <div className="space-y-4">
    <PageHeader title={user.role === 'doctor' && doctorId === String(user.user_id) ? 'My schedule' : 'Appointments'} actions={<>
      {can('appointments.manage', 'reports.view') && <Button variant="secondary" onClick={openReport}>Daily report</Button>}
      {can('appointments.manage') && <Button variant="secondary" onClick={() => { setError(null); setWalkIn(true) }}>Walk-in</Button>}
      {can('appointments.manage') && <Button onClick={() => { setPreset(null); setBooking(true) }}>Book appointment</Button>}</>} />
    <Alert tone="green">{notice}</Alert><Alert>{error}</Alert>
    <Card>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Button size="sm" variant="secondary" onClick={() => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() - step); setDate(d.toLocaleDateString('en-CA')) }} aria-label={view === 'week' ? 'Previous week' : 'Previous day'}>←</Button>
        <div className="w-44"><Input label="Date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <Button size="sm" variant="secondary" onClick={() => { const d = new Date(date + 'T12:00:00'); d.setDate(d.getDate() + step); setDate(d.toLocaleDateString('en-CA')) }} aria-label={view === 'week' ? 'Next week' : 'Next day'}>→</Button>
        <Button size="sm" variant="ghost" onClick={() => setDate(today())}>Today</Button>
        <div className="w-64"><Select label="Doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}><option value="">All doctors</option>{doctors.map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}</option>)}</Select></div>
        <div className="ms-auto flex rounded-md border" role="group" aria-label="View">
          {(['day', 'week'] as const).map((v) => <button key={v} aria-pressed={view === v} onClick={() => switchView(v)}
            className={`px-3 py-1.5 text-sm first:rounded-s-md last:rounded-e-md ${view === v ? 'bg-brand-600 text-on-brand' : 'hover:bg-slate-50'}`}>{v === 'day' ? 'Day list' : 'Week calendar'}</button>)}
        </div>
      </div>
      {view === 'week' ? <WeekCalendar start={weekStart(date)} rows={rows} onPickDay={(d) => { setDate(d); switchView('day') }} /> : <Table rows={rows} rowKey={(a) => a.appointment_id} empty="No appointments on this day" columns={[
        { key: 't', header: 'Time', render: (a) => <span className="whitespace-nowrap font-medium">{time(a.appointment_at)}{a.is_walk_in && <Badge tone="amber">walk-in</Badge>}</span> },
        { key: 'p', header: 'Patient', render: (a) => <Link className="text-brand-700 hover:underline" to={`/patients/${a.Patient.patient_id}`}>{a.Patient.full_name}</Link> },
        { key: 'mrn', header: 'MRN', render: (a) => <span className="font-mono text-xs">{a.Patient.mrn}</span> },
        { key: 'd', header: 'Doctor', render: (a) => a.doctor.full_name },
        { key: 'r', header: 'Reason', render: (a) => a.reason ?? '' },
        { key: 's', header: 'Status', render: (a) => <span className="flex gap-1"><Badge tone={TONE[a.status]}>{a.status.replace('_', ' ')}</Badge>{a.queue_number && <Badge>#{a.queue_number}</Badge>}{a.recurrence_group_id && <Badge tone="blue">recurring</Badge>}</span> },
        { key: 'x', header: '', render: (a) => <div className="flex flex-wrap gap-1">
          {can('appointments.manage') && a.status === 'scheduled' && <Button size="sm" onClick={() => act(a, 'check-in', {}, 'Checked in.')}>Check in</Button>}
          {(user.role === 'doctor' || can('appointments.manage')) && a.status === 'checked_in' && <Button size="sm" onClick={() => act(a, 'status', { status: 'in_progress' }, 'Consultation started.')}>Start</Button>}
          {(user.role === 'doctor' || can('appointments.manage')) && a.status === 'in_progress' && <Button size="sm" onClick={() => act(a, 'status', { status: 'completed' }, 'Completed.')}>Complete</Button>}
          {can('appointments.manage') && a.status === 'scheduled' && <Button size="sm" variant="secondary" onClick={() => setResched(a)}>Reschedule</Button>}
          {can('appointments.manage') && ['scheduled', 'checked_in'].includes(a.status) && <Button size="sm" variant="ghost" onClick={() => { const r = window.prompt('Reason for cancelling (optional)'); if (r !== null) act(a, 'cancel', { reason: r || undefined }, 'Cancelled.') }}>Cancel</Button>}
          {can('appointments.manage') && a.status === 'scheduled' && <Button size="sm" variant="ghost" onClick={() => act(a, 'status', { status: 'no_show' }, 'Marked no-show.')}>No-show</Button>}
        </div> },
      ]} />}
    </Card>
    <BookingModal open={booking} onClose={() => setBooking(false)} onDone={() => { setNotice('Appointment booked.'); load() }} patient={preset} />
    <BookingModal open={!!resched} onClose={() => setResched(null)} onDone={() => { setNotice('Appointment moved.'); load() }} reschedule={resched} />
    <Modal open={walkIn} title="Register walk-in" onClose={() => setWalkIn(false)}>
      <div className="space-y-3"><Alert>{error}</Alert>
        <PatientPicker value={wiPatient} onChange={setWiPatient} />
        <p className="text-xs text-slate-500">New patient? <Link to="/patients/new" className="text-brand-600">Register them first</Link>.</p>
        <Select label="Doctor" value={wiDoctor} onChange={(e) => setWiDoctor(e.target.value)}><option value="">Select</option>{doctors.map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}</option>)}</Select>
        <Select label="Triage priority" value={wiTriage} onChange={(e) => setWiTriage(e.target.value)}><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option></Select>
        <Button disabled={!wiPatient || !wiDoctor} onClick={saveWalkIn}>Add to queue</Button></div>
    </Modal>
    <Modal open={!!report} title={`Daily appointment report — ${date}`} onClose={() => setReport(null)} wide>
      {report && <div className="space-y-3">
        <Table rows={report.summary} rowKey={(r: any) => r.doctor} empty="No appointments" columns={['doctor', 'total', 'walk_ins', 'scheduled', 'checked_in', 'completed', 'cancelled', 'no_show'].map((k) => ({ key: k, header: k.replace('_', ' ') }))} />
        <p className="text-sm">Total: <b>{report.total}</b></p>
        <Button variant="secondary" onClick={downloadCsv}>Download CSV</Button></div>}
    </Modal>
  </div>
}
