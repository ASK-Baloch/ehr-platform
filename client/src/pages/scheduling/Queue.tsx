import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { api } from '../../lib/api'
import { Badge, Card, PageHeader } from '../../components/ui'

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
        {queue.length === 0 ? <p className="text-sm text-slate-500">No one waiting</p> : <ol className="space-y-2">{queue.map((q: any) => <li key={q.appointment_id} className="flex items-center justify-between rounded bg-slate-50 px-3 py-2 text-sm">
          <span><b className="mr-2 font-mono">#{q.queue_number}</b>{q.Patient.full_name}{q.is_walk_in ? <span className="ml-1 text-xs text-slate-500">(walk-in)</span> : ''}</span>
          {q.status === 'in_progress' ? <Badge tone="green">with doctor</Badge> : <span className="text-slate-600">~{q.estimated_wait_minutes} min</span>}</li>)}</ol>}
      </Card>)}
    </div>
  </div>
}
