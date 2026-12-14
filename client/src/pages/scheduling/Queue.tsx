import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { api } from '../../lib/api'
import { Badge, Card, PageHeader } from '../../components/ui'

const TRIAGE_TONE: Record<string, 'red' | 'amber' | 'slate'> = { emergency: 'red', urgent: 'amber', routine: 'slate' }
const minutesSince = (iso: string) => Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))

/** F-045 queue status, F-050 estimated waits. Updates live over Socket.io. */
export default function Queue() {
  const [data, setData] = useState<any[]>([])
  useEffect(() => {
    const load = () => api.get('/scheduling/queue').then((r) => setData(r.data))
    load()
    const s = io({ path: '/api/socket.io', withCredentials: true }); s.on('queue:update', load)
    const t = setInterval(load, 60_000)
    return () => { s.disconnect(); clearInterval(t) }
  }, [])
  return <div className="space-y-4">
    <PageHeader title="Patient queue" subtitle="Live, updates as patients are checked in and seen" actions={<a href="/queue-display" target="_blank" className="rounded-md border px-3 py-2 text-sm">Open waiting-room display ↗</a>} />
    <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
      {data.map(({ doctor, queue }) => <Card key={doctor.user_id} title={`${doctor.full_name} · ${queue.length} waiting`}>
        {queue.length === 0 ? <p className="text-sm text-slate-500">No one waiting</p> : <ol className="space-y-2">{queue.map((q: any) => <li key={q.appointment_id} className="flex items-start justify-between gap-3 rounded bg-slate-50 px-3 py-2 text-sm">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><b className="font-mono">#{q.queue_number}</b><span className="font-medium">{q.Patient.full_name}</span>
              {q.triage_priority && q.triage_priority !== 'routine' ? <Badge tone={TRIAGE_TONE[q.triage_priority]}>{q.triage_priority}</Badge> : <Badge>routine</Badge>}
              {q.is_walk_in && <span className="text-xs text-slate-500">walk-in</span>}</div>
            {q.reason && <p className="mt-0.5 truncate text-xs text-slate-500" title={q.reason}>{q.reason}</p>}
          </div>
          <div className="shrink-0 text-end">
            {q.status === 'in_progress' ? <Badge tone="green">with doctor</Badge> : <span className="text-slate-600">~{q.estimated_wait_minutes} min</span>}
            {q.checked_in_at && q.status !== 'in_progress' && <p className="mt-0.5 text-xs text-slate-500">waiting {minutesSince(q.checked_in_at)} min</p>}
          </div></li>)}</ol>}
      </Card>)}
    </div>
  </div>
}
