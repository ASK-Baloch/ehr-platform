import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Table, fmtDate, fmtDateTime } from '../../components/ui'

/** F-002 role workspaces: doctor (today's patients, open encounters, referrals), nurse (ward census), front desk (follow-ups to book). */
const today = () => new Date().toLocaleDateString('en-CA')
const lastVitals = (v: any) => { const s = v.VitalSigns?.[0]; if (!s) return '—'; return [s.blood_pressure && `BP ${s.blood_pressure}`, s.pulse_bpm && `P ${s.pulse_bpm}`, s.spo2_percent && `SpO₂ ${s.spo2_percent}%`].filter(Boolean).join(' · ') || '—' }
const hasCritical = (v: any) => Object.values(v.VitalSigns?.[0]?.abnormal_flags ?? {}).some((f: any) => String(f).startsWith('critical'))

export default function ClinicalDashboard({ role }: { role: string }) {
  const can = useCan(); const navigate = useNavigate()
  const [appts, setAppts] = useState<any[]>([]); const [openVisits, setOpenVisits] = useState<any[]>([]); const [inpatients, setInpatients] = useState<any[]>([])
  const [referrals, setReferrals] = useState<any[]>([]); const [followUps, setFollowUps] = useState<any[]>([]); const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const jobs: Promise<unknown>[] = []
    if (role === 'doctor') {
      jobs.push(api.get('/scheduling/appointments', { params: { date: today() } }).then((r) => setAppts(r.data.filter((a: any) => !['cancelled', 'rescheduled'].includes(a.status)))))
      jobs.push(api.get('/clinical/referrals').then((r) => setReferrals(r.data.filter((x: any) => x.status === 'sent'))))
    }
    if (can('patients.view_clinical')) {
      jobs.push(api.get('/clinical/open-visits').then((r) => setOpenVisits(r.data)))
      jobs.push(api.get('/clinical/inpatients').then((r) => setInpatients(r.data)))
    }
    if (can('appointments.manage')) jobs.push(api.get('/clinical/follow-ups').then((r) => setFollowUps(r.data)))
    Promise.all(jobs).catch((e) => setError(errorMessage(e)))
  }, [role]) // eslint-disable-line react-hooks/exhaustive-deps

  async function start(a: any) {
    try { const r = await api.post('/clinical/visits', { patient_id: a.patient_id, appointment_id: a.appointment_id }); navigate(`/visits/${r.data.visit_id}`) } catch (e) { setError(errorMessage(e)) }
  }
  async function referral(id: number, status: string) {
    await api.post(`/clinical/referrals/${id}/status`, { status }); setReferrals(referrals.filter((r) => r.referral_id !== id))
  }
  const pt = (v: any) => v.MedicalRecord?.Patient
  const censusCols = [
    { key: 'w', header: 'Ward / bed', render: (v: any) => v.Ward ? `${v.Ward.name} · ${v.bed_number ?? '?'}` : <Badge tone="red">{v.visit_type}</Badge> },
    { key: 'p', header: 'Patient', render: (v: any) => <><b>{pt(v).full_name}</b> <span className="font-mono text-xs text-slate-500">{pt(v).mrn}</span>{pt(v).PatientAllergies?.length > 0 && <> <Badge tone="red">⚠ allergy</Badge></>}</> },
    { key: 'a', header: 'Admitted', render: (v: any) => fmtDateTime(v.admitted_at) }, { key: 'd', header: 'Attending', render: (v: any) => v.doctor?.full_name ?? '—' },
    { key: 'v', header: 'Last vitals', render: (v: any) => <span className={hasCritical(v) ? 'font-semibold text-red-700' : ''}>{hasCritical(v) && '‼ '}{lastVitals(v)}</span> },
  ]

  return <div className="space-y-4">
    <Alert>{error}</Alert>
    {role === 'doctor' && <div className="grid gap-4 sm:grid-cols-3">
      <Card><div className="text-sm text-slate-500">Today's appointments</div><div className="text-3xl font-semibold">{appts.length}</div></Card>
      <Card><div className="text-sm text-slate-500">Open encounters</div><div className="text-3xl font-semibold">{openVisits.length}</div></Card>
      <Card><div className="text-sm text-slate-500">New referrals</div><div className="text-3xl font-semibold">{referrals.length}</div></Card>
    </div>}
    {role === 'doctor' && <Card title="Today's schedule" actions={<Link to="/queue"><Button size="sm" variant="secondary">Queue</Button></Link>}>
      <Table rows={appts} rowKey={(a: any) => a.appointment_id} empty="No appointments today" columns={[
        { key: 't', header: 'Time', render: (a: any) => new Date(a.appointment_at).toLocaleTimeString('en-US', { timeStyle: 'short' }) },
        { key: 'p', header: 'Patient', render: (a: any) => <Link className="text-brand-700 hover:underline" to={`/patients/${a.patient_id}?tab=clinical`}>{a.Patient?.full_name}</Link> },
        { key: 'r', header: 'Reason', render: (a: any) => a.reason ?? '' },
        { key: 's', header: 'Status', render: (a: any) => <Badge tone={a.status === 'checked_in' ? 'amber' : a.status === 'completed' ? 'green' : a.status === 'no_show' ? 'red' : 'blue'}>{a.status.replace('_', ' ')}</Badge> },
        { key: 'x', header: '', render: (a: any) => ['scheduled', 'checked_in', 'in_progress'].includes(a.status) && <Button size="sm" onClick={() => start(a)}>{a.status === 'in_progress' ? 'Resume' : 'Start visit'}</Button> }]} />
    </Card>}
    {role === 'doctor' && referrals.length > 0 && <Card title="Referrals for you">
      <Table rows={referrals} rowKey={(r: any) => r.referral_id} columns={[
        { key: 'p', header: 'Patient', render: (r: any) => pt(r.Visit)?.full_name }, { key: 'f', header: 'From', render: (r: any) => r.referrer?.full_name },
        { key: 'r', header: 'Reason', render: (r: any) => r.reason }, { key: 'd', header: 'See by', render: (r: any) => fmtDate(r.follow_up_at?.slice(0, 10)) },
        { key: 'x', header: '', render: (r: any) => <div className="flex gap-1"><Button size="sm" onClick={() => referral(r.referral_id, 'accepted')}>Accept</Button><Button size="sm" variant="ghost" onClick={() => referral(r.referral_id, 'declined')}>Decline</Button></div> }]} />
    </Card>}
    {can('patients.view_clinical') && <Card title={role === 'nurse' ? 'Outpatients waiting for vitals / care' : 'Open encounters'}>
      <Table rows={openVisits} rowKey={(v: any) => v.visit_id} empty="None" onRowClick={(v: any) => navigate(`/visits/${v.visit_id}`)} columns={[
        { key: 'p', header: 'Patient', render: (v: any) => pt(v).full_name }, { key: 'm', header: 'MRN', render: (v: any) => <span className="font-mono">{pt(v).mrn}</span> },
        { key: 'c', header: 'Complaint', render: (v: any) => v.chief_complaint ?? '' }, { key: 'd', header: 'Doctor', render: (v: any) => v.doctor?.full_name ?? '—' },
        { key: 't', header: 'Started', render: (v: any) => fmtDateTime(v.created_at) }]} />
    </Card>}
    {can('patients.view_clinical') && <Card title="Inpatient census">
      <Table rows={inpatients} rowKey={(v: any) => v.visit_id} empty="No admitted patients" onRowClick={(v: any) => navigate(`/visits/${v.visit_id}`)} columns={censusCols} />
    </Card>}
    {can('appointments.manage') && <Card title="Follow-ups to book" actions={<Link to="/appointments"><Button size="sm" variant="secondary">Appointments</Button></Link>}>
      <Table rows={followUps} rowKey={(f: any) => f.note_id} empty="No follow-ups waiting" columns={[
        { key: 'd', header: 'Due', render: (f: any) => fmtDate(f.follow_up_at?.slice(0, 10)) },
        { key: 'p', header: 'Patient', render: (f: any) => <Link className="text-brand-700 hover:underline" to={`/patients/${f.patient.patient_id}`}>{f.patient.full_name}</Link> },
        { key: 'ph', header: 'Phone', render: (f: any) => f.patient.phone ?? '—' }, { key: 'dr', header: 'Doctor', render: (f: any) => f.doctor?.full_name },
        { key: 'x', header: '', render: (f: any) => <Link to={`/appointments?patient=${f.patient.patient_id}`}><Button size="sm">Book</Button></Link> }]} />
    </Card>}
  </div>
}
