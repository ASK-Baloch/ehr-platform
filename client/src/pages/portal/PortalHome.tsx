import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useAppSelector } from '../../store'
import { Alert, Badge, Button, Card, PageHeader, Table, fmtDate, fmtDateTime } from '../../components/ui'
import BookingModal from '../../components/BookingModal'

/** Patient portal (1.5.1 Patient Portal Self-Service): own details, appointments, and record download. */
export default function PortalHome() {
  const user = useAppSelector((s) => s.auth.user)!
  const [me, setMe] = useState<any>(null); const [appts, setAppts] = useState<any[]>([])
  const [booking, setBooking] = useState(false); const [resched, setResched] = useState<any | null>(null)
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null)
  const load = useCallback(async () => {
    const a = await api.get('/scheduling/appointments', { params: { upcoming: 1 } }); setAppts(a.data.filter((x: any) => x.status === 'scheduled'))
    const pid = a.data[0]?.Patient?.patient_id
    const pr = await api.get('/portal/me').catch(() => null); if (pr) setMe(pr.data); else if (pid) setMe((await api.get(`/patients/${pid}`)).data)
  }, [])
  useEffect(() => { load() }, [load])
  const cancel = async (a: any) => { if (!window.confirm('Cancel this appointment?')) return
    try { await api.post(`/scheduling/appointments/${a.appointment_id}/cancel`, {}); setMsg({ tone: 'green', text: 'Appointment cancelled.' }); load() } catch (e) { setMsg({ tone: 'red', text: errorMessage(e) }) } }
  return <div className="max-w-4xl space-y-4">
    <PageHeader title={`Hello, ${user.full_name.split(' ')[0]}`} subtitle={me ? `MRN ${me.mrn}` : ''} actions={<Button onClick={() => setBooking(true)}>Book an appointment</Button>} />
    <Alert tone={msg?.tone}>{msg?.text}</Alert>
    <Card title="Upcoming appointments">
      <Table rows={appts} rowKey={(a) => a.appointment_id} empty="You have no upcoming appointments" columns={[
        { key: 'w', header: 'When', render: (a) => fmtDateTime(a.appointment_at) }, { key: 'd', header: 'Doctor', render: (a) => `${a.doctor.full_name}${a.doctor.specialty ? ' · ' + a.doctor.specialty : ''}` },
        { key: 's', header: '', render: () => <Badge tone="blue">confirmed</Badge> },
        { key: 'x', header: '', render: (a) => <div className="flex gap-1"><Button size="sm" variant="secondary" onClick={() => setResched(a)}>Reschedule</Button><Button size="sm" variant="ghost" onClick={() => cancel(a)}>Cancel</Button></div> }]} />
    </Card>
    {me && <Card title="My information" actions={<Button size="sm" variant="secondary" onClick={() => openBlob(`/patients/${me.patient_id}/export.pdf`, `my-record-${me.mrn}.pdf`)}>Download my record (PDF)</Button>}>
      <dl className="grid grid-cols-[9rem_1fr] gap-y-1 text-sm">
        <dt className="text-slate-500">Date of birth</dt><dd>{fmtDate(me.date_of_birth)}</dd><dt className="text-slate-500">Phone</dt><dd>{me.phone ?? '—'}</dd>
        <dt className="text-slate-500">Allergies</dt><dd>{me.PatientAllergies?.length ? me.PatientAllergies.map((a: any) => a.allergen).join(', ') : 'None recorded'}</dd>
        <dt className="text-slate-500">Insurance</dt><dd>{me.PatientInsurances?.map((i: any) => i.provider_name).join(', ') || 'None on file'}</dd>
      </dl>
      <p className="mt-3 text-xs text-slate-500">Something wrong? Please tell the front desk at your next visit.</p>
    </Card>}
    <BookingModal open={booking} onClose={() => setBooking(false)} onDone={() => { setMsg({ tone: 'green', text: 'Appointment booked. You will get a reminder before your visit.' }); load() }} selfService />
    <BookingModal open={!!resched} onClose={() => setResched(null)} onDone={() => { setMsg({ tone: 'green', text: 'Appointment moved.' }); load() }} reschedule={resched} />
  </div>
}
