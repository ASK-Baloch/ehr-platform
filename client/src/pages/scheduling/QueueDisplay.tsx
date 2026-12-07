import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'
import { api } from '../../lib/api'

/** Waiting-room screen: first name + initial and MRN suffix only (HIPAA minimum necessary). */
export default function QueueDisplay() {
  const [data, setData] = useState<any[]>([]); const [now, setNow] = useState(new Date())
  useEffect(() => {
    const load = () => api.get('/scheduling/queue', { params: { display: 1 } }).then((r) => setData(r.data))
    load()
    const s = io({ path: '/api/socket.io', withCredentials: true }); s.emit('join-queue-display'); s.on('queue:update', load)
    const t = setInterval(() => { setNow(new Date()); load() }, 30_000)
    return () => { s.disconnect(); clearInterval(t) }
  }, [])
  return <div className="min-h-full bg-slate-900 p-8 text-white">
    <div className="mb-8 flex items-center justify-between"><h1 className="text-4xl font-bold">Now serving</h1><div className="text-3xl tabular-nums">{now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</div></div>
    <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
      {data.filter((d) => d.queue.length).map(({ doctor, queue }) => <section key={doctor.user_id} className="rounded-2xl bg-slate-800 p-6">
        <h2 className="mb-4 text-2xl font-semibold">{doctor.full_name}</h2>
        <ol className="space-y-3 text-2xl">{queue.slice(0, 6).map((q: any, i: number) => <li key={i} className={`flex justify-between rounded-lg px-4 py-3 ${q.status === 'in_progress' ? 'bg-green-600' : 'bg-slate-700'}`}>
          <span><b className="me-3 font-mono">#{q.queue_number}</b>{q.label}</span><span>{q.status === 'in_progress' ? 'Now' : `~${q.estimated_wait_minutes} min`}</span></li>)}</ol>
      </section>)}
    </div>
  </div>
}
