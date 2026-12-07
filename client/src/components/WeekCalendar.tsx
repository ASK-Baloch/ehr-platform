import { Link } from 'react-router-dom'

/** Spec 2.5.1 appointment calendar view: one week, a column per day, appointments placed by start time. */
const STATUS: Record<string, { cls: string; label: string }> = {
  scheduled: { cls: 'border-blue-600 bg-blue-50', label: 'Scheduled' },
  checked_in: { cls: 'border-amber-600 bg-amber-50', label: 'Checked in' },
  in_progress: { cls: 'border-amber-600 bg-amber-50', label: 'In progress' },
  completed: { cls: 'border-green-700 bg-green-50', label: 'Completed' },
  cancelled: { cls: 'border-slate-400 bg-slate-50 line-through', label: 'Cancelled' },
  no_show: { cls: 'border-red-600 bg-red-50', label: 'No-show' },
}
const ROW = 48 // px per hour

export const weekStart = (iso: string) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA') }
export const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA') }

export default function WeekCalendar({ start, rows, onPickDay, slotMinutes = 15 }: { start: string; rows: any[]; onPickDay: (iso: string) => void; slotMinutes?: number }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const today = new Date().toLocaleDateString('en-CA')
  const hours = rows.map((a) => new Date(a.appointment_at).getHours())
  const first = Math.min(8, ...hours); const last = Math.max(17, ...hours) + 1
  const byDay = (iso: string) => rows.filter((a) => new Date(a.appointment_at).toLocaleDateString('en-CA') === iso)
  return <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Week calendar">
    <div className="grid min-w-[760px]" style={{ gridTemplateColumns: `56px repeat(7, minmax(0, 1fr))` }}>
      <div />
      {days.map((d) => { const dt = new Date(d + 'T12:00:00'); const n = byDay(d).filter((a) => a.status !== 'cancelled').length
        return <button key={d} onClick={() => onPickDay(d)} className={`border-b border-s border-slate-200 px-2 py-1 text-start text-sm hover:bg-slate-50 ${d === today ? 'bg-brand-50 font-semibold' : ''}`}>
          <div>{dt.toLocaleDateString('en-US', { weekday: 'short' })} {dt.getDate()}</div><div className="text-xs font-normal text-slate-600">{n} booked<span className="sr-only">, open day list</span></div></button> })}
      <div className="relative" style={{ height: (last - first) * ROW }}>
        {Array.from({ length: last - first }, (_, i) => <div key={i} className="absolute end-1 text-xs text-slate-500" style={{ top: i * ROW - 6 }}>
          {new Date(2000, 0, 1, first + i).toLocaleTimeString('en-US', { hour: 'numeric' })}</div>)}
      </div>
      {days.map((d) => <div key={d} className="relative border-s border-slate-200" style={{ height: (last - first) * ROW, backgroundImage: `repeating-linear-gradient(to bottom, #e5e7eb 0 1px, transparent 1px ${ROW}px)` }}>
        {byDay(d).map((a) => {
          const t = new Date(a.appointment_at); const top = (t.getHours() - first + t.getMinutes() / 60) * ROW
          const s = STATUS[a.status] ?? STATUS.scheduled
          const time = t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
          return <Link key={a.appointment_id} to={`/patients/${a.Patient.patient_id}`} title={`${time} ${a.Patient.full_name} with ${a.doctor.full_name} (${s.label})${a.reason ? ': ' + a.reason : ''}`}
            className={`absolute inset-x-0.5 truncate rounded border-s-4 px-1 text-[11px] leading-tight text-slate-900 hover:z-10 hover:shadow ${s.cls}`}
            style={{ top: top + 1, height: Math.max(18, (slotMinutes / 60) * ROW - 2) }}>
            <b>{time}</b> {a.Patient.full_name}<span className="sr-only">, {a.doctor.full_name}, {s.label}</span></Link>
        })}
      </div>)}
    </div>
    <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600">{Object.entries(STATUS).map(([k, s]) =>
      <span key={k} className="flex items-center gap-1"><span className={`inline-block h-3 w-3 rounded-sm border-s-4 ${s.cls}`} />{s.label}</span>)}</div>
  </div>
}
