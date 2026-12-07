import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { io } from 'socket.io-client'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Modal, PageHeader, Select, Textarea, Input, fmtDateTime } from '../../components/ui'
import PatientPicker from '../../components/PatientPicker'

/** 1.5.6 Inter-department messaging. */
export default function Messages() {
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const [box, setBox] = useState<'inbox' | 'sent'>('inbox'); const [rows, setRows] = useState<any[]>([]); const [unread, setUnread] = useState(0)
  const [thread, setThread] = useState<any[] | null>(null); const [compose, setCompose] = useState(false); const [reply, setReply] = useState('')
  const [error, setError] = useState<string | null>(null)
  const threadId = params.get('thread')
  const load = useCallback(() => api.get('/messages', { params: { box } }).then((r) => { setRows(r.data.rows); if (r.data.unread != null) setUnread(r.data.unread) }).catch((e) => setError(errorMessage(e))), [box])
  useEffect(() => { load() }, [load])
  useEffect(() => { const s = io({ path: '/api/socket.io', withCredentials: true }); s.on('message', () => load()); return () => { s.disconnect() } }, [load])
  const openThread = useCallback(async (id: string) => {
    try { setThread((await api.get(`/messages/thread/${id}`)).data); await api.post(`/messages/thread/${id}/read`); load() } catch (e) { setError(errorMessage(e)) }
  }, [load])
  useEffect(() => { if (threadId) openThread(threadId); else setThread(null) }, [threadId, openThread])
  const sendReply = async (e: FormEvent) => {
    e.preventDefault(); if (!thread || !reply.trim()) return
    const last = thread[thread.length - 1]
    try { await api.post('/messages', { reply_to: last.message_id, body: reply }); setReply(''); openThread(threadId!) } catch (err) { setError(errorMessage(err)) }
  }
  return <div className="space-y-4">
    <PageHeader title="Messages" subtitle="Secure messages between staff and departments" actions={<Button onClick={() => setCompose(true)}>New message</Button>} />
    <Alert>{error}</Alert>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <Card>
        <div role="tablist" className="mb-2 flex gap-1 border-b">{(['inbox', 'sent'] as const).map((b) => <button key={b} role="tab" aria-selected={box === b} onClick={() => setBox(b)}
          className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${box === b ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600'}`}>{b === 'inbox' ? `Inbox${unread ? ` (${unread})` : ''}` : 'Sent'}</button>)}</div>
        {rows.length === 0 && <p className="p-3 text-sm text-slate-500">No messages.</p>}
        <ul className="divide-y">{rows.map((m) => <li key={m.message_id}>
          <button onClick={() => setParams({ thread: m.thread_id })} className={`w-full px-2 py-2 text-start text-sm hover:bg-slate-50 ${threadId === m.thread_id ? 'bg-brand-50' : ''}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={box === 'inbox' && !m.read_at ? 'font-semibold' : ''}>{box === 'inbox' ? m.sender?.full_name : m.department_id ? `${m.Department?.name} (${m.recipients})` : m.recipient?.full_name}</span>
              <span className="shrink-0 text-xs text-slate-500">{fmtDateTime(m.created_at)}</span></div>
            <div className="flex items-center gap-1 truncate text-slate-600">{m.priority === 'urgent' && <Badge tone="red">Urgent</Badge>}{m.Patient && <Badge tone="blue">{m.Patient.full_name}</Badge>}<span className="truncate">{m.subject || m.body}</span></div>
            {box === 'sent' && m.department_id && <div className="text-xs text-slate-500">Read by {m.read} of {m.recipients}</div>}
          </button></li>)}</ul>
      </Card>
      <Card title={thread ? thread[0].subject || 'Conversation' : 'Conversation'}>
        {!thread ? <p className="text-sm text-slate-500">Choose a message to read it.</p> : <div className="space-y-3">
          {thread[0].Patient && <p className="text-sm">About patient: <a className="text-brand-700 underline" href={`/patients/${thread[0].Patient.patient_id}`}>{thread[0].Patient.full_name} (MRN {thread[0].Patient.mrn})</a></p>}
          <ol className="space-y-2">{thread.map((m) => <li key={m.message_id} className="rounded-md border p-3">
            <div className="mb-1 flex justify-between text-xs text-slate-500"><span className="font-medium text-slate-800">{m.sender?.full_name}</span><span>{fmtDateTime(m.created_at)}</span></div>
            <p className="whitespace-pre-wrap text-sm">{m.body}</p></li>)}</ol>
          <form onSubmit={sendReply} className="space-y-2"><Textarea label="Reply" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} /><Button type="submit" disabled={!reply.trim()}>Send reply</Button></form>
        </div>}
      </Card>
    </div>
    <Compose open={compose} onClose={() => setCompose(false)} canPatient={can('patients.view')} onSent={(id) => { setCompose(false); setBox('sent'); setParams({ thread: id }) }} />
  </div>
}

function Compose({ open, onClose, onSent, canPatient }: { open: boolean; onClose: () => void; onSent: (threadId: string) => void; canPatient: boolean }) {
  const [dir, setDir] = useState<any>({ users: [], departments: [] }); const [to, setTo] = useState(''); const [subject, setSubject] = useState(''); const [body, setBody] = useState('')
  const [priority, setPriority] = useState('normal'); const [patient, setPatient] = useState<any>(null); const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { api.get('/messages/recipients').then((r) => setDir(r.data)); setTo(''); setSubject(''); setBody(''); setPriority('normal'); setPatient(null); setError(null) } }, [open])
  const send = async (e: FormEvent) => {
    e.preventDefault(); setError(null)
    const [kind, id] = to.split(':')
    try {
      const r = await api.post('/messages', { [kind === 'd' ? 'department_id' : 'recipient_user_id']: Number(id), subject: subject || null, body, priority, patient_id: patient?.patient_id ?? null })
      onSent(r.data.thread_id)
    } catch (err) { setError(errorMessage(err)) }
  }
  return <Modal open={open} title="New message" onClose={onClose}>
    <form onSubmit={send} className="space-y-3">
      <Alert>{error}</Alert>
      <Select label="To" value={to} onChange={(e) => setTo(e.target.value)} required>
        <option value="">Choose a person or department…</option>
        <optgroup label="Departments">{dir.departments.map((x: any) => <option key={x.department_id} value={`d:${x.department_id}`}>{x.name} (everyone)</option>)}</optgroup>
        <optgroup label="People">{dir.users.map((u: any) => <option key={u.user_id} value={`u:${u.user_id}`}>{u.full_name} · {u.Role?.name}{u.Department ? ` · ${u.Department.name}` : ''}</option>)}</optgroup>
      </Select>
      <Input label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
      <Textarea label="Message" rows={5} value={body} onChange={(e) => setBody(e.target.value)} required />
      {canPatient && <PatientPicker label="About a patient (optional)" value={patient} onChange={setPatient} />}
      <Select label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="normal">Normal</option><option value="urgent">Urgent</option></Select>
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!to || !body.trim()}>Send</Button></div>
    </form>
  </Modal>
}
