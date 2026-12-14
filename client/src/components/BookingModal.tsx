import { useEffect, useState } from 'react'
import { api, errorMessage } from '../lib/api'
import { Alert, Button, Input, Modal, Select, Textarea } from './ui'
import PatientPicker, { type PatientLite } from './PatientPicker'
import { facilityDate, facilityToday } from '../lib/facilityTime'

const today = () => facilityToday()

/** Book (F-042) or reschedule (F-046) using the doctor availability calendar (F-041); supports recurring bookings (F-049). */
export default function BookingModal({ open, onClose, onDone, patient, selfService, reschedule }: {
  open: boolean; onClose: () => void; onDone: () => void; patient?: PatientLite | null; selfService?: boolean; reschedule?: any
}) {
  const [doctors, setDoctors] = useState<any[]>([])
  const [pt, setPt] = useState<PatientLite | null>(patient ?? null)
  const [doctorId, setDoctorId] = useState(''); const [date, setDate] = useState(today())
  const [slots, setSlots] = useState<any[]>([]); const [slot, setSlot] = useState<string | null>(null)
  const [reason, setReason] = useState(''); const [recur, setRecur] = useState(''); const [count, setCount] = useState('4')
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { api.get('/reference/doctors').then((r) => setDoctors(r.data)); setPt(patient ?? null); setSlot(null); setError(null)
    if (reschedule) { setDoctorId(String(reschedule.doctor_user_id)); setDate(facilityDate(reschedule.appointment_at)) } } }, [open, patient, reschedule])
  useEffect(() => { if (doctorId && date) api.get('/scheduling/slots', { params: { doctorId, date } }).then((r) => { setSlots(r.data); setSlot(null) }) }, [doctorId, date])

  async function submit() {
    setError(null); setBusy(true)
    try {
      if (reschedule) await api.post(`/scheduling/appointments/${reschedule.appointment_id}/reschedule`, { appointment_at: slot, doctor_user_id: Number(doctorId) })
      else await api.post('/scheduling/appointments', { patient_id: selfService ? undefined : pt?.patient_id, doctor_user_id: Number(doctorId), appointment_at: slot, reason: reason || null,
        recurrence: recur ? { frequency: recur, count: Number(count) } : undefined })
      onDone(); onClose()
    } catch (e: any) {
      const sug = e?.response?.data?.details?.suggestions
      setError(errorMessage(e) + (sug?.length ? `. Free times that day: ${sug.map((s: any) => s.time).join(', ')}` : ''))
      api.get('/scheduling/slots', { params: { doctorId, date } }).then((r) => setSlots(r.data))
    } finally { setBusy(false) }
  }

  return <Modal open={open} title={reschedule ? 'Reschedule appointment' : 'Book appointment'} onClose={onClose} wide>
    <div className="space-y-4">
      <Alert>{error}</Alert>
      {!selfService && !reschedule && <PatientPicker value={pt} onChange={setPt} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Doctor" value={doctorId} onChange={(e) => setDoctorId(e.target.value)}><option value="">Select a doctor</option>
          {doctors.map((d) => <option key={d.user_id} value={d.user_id}>{d.full_name}{d.specialty ? ` — ${d.specialty}` : ''}</option>)}</Select>
        <Input label="Date" type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} />
      </div>
      {doctorId && <div>
        <span className="mb-1 block text-sm font-medium text-slate-700">Available times</span>
        {slots.length === 0 ? <p className="text-sm text-slate-500">The doctor has no hours on this date.</p>
          : <div className="flex flex-wrap gap-2">{slots.map((s) => <button key={s.start} type="button" disabled={!s.available} onClick={() => setSlot(s.start)} aria-pressed={slot === s.start}
            className={`rounded-md border px-3 py-1.5 text-sm ${slot === s.start ? 'border-brand-600 bg-brand-600 text-on-brand' : s.available ? 'border-slate-300 hover:border-brand-500' : 'cursor-not-allowed border-line bg-slate-100 text-slate-400 line-through'}`}>{s.time}</button>)}</div>}
      </div>}
      {!reschedule && <>
        <Textarea label="Reason for visit" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        {!selfService && <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Repeat" value={recur} onChange={(e) => setRecur(e.target.value)}><option value="">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option></Select>
          {recur && <Input label="Number of visits" type="number" min={2} max={52} value={count} onChange={(e) => setCount(e.target.value)} />}
        </div>}
      </>}
      <Button disabled={busy || !slot || (!selfService && !reschedule && !pt)} onClick={submit}>{reschedule ? 'Move appointment' : 'Book'}</Button>
    </div>
  </Modal>
}
