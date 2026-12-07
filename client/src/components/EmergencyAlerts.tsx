import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../lib/api'
import { Alert, Button, Input, Modal, Select, Textarea } from './ui'

/** 1.5.6 Emergency alerts: a banner that stays until acknowledged, and the form staff use to send one. */
export function EmergencyBanner({ alerts, onDismiss }: { alerts: { notification_id: number; message: string; at: string }[]; onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (!alerts.length) return
    try { const ctx = new AudioContext(); const o = ctx.createOscillator(); o.frequency.value = 880; o.connect(ctx.destination); o.start(); setTimeout(() => { o.stop(); ctx.close() }, 400) } catch { /* audio may be blocked */ }
  }, [alerts.length])
  if (!alerts.length) return null
  return <div role="alert" aria-live="assertive" className="border-b-2 border-red-800 bg-red-700 text-white">
    {alerts.map((a) => <div key={a.notification_id} className="flex items-center justify-between gap-3 px-4 py-2">
      <span className="font-semibold"><span aria-hidden>⚠ </span>{a.message} <span className="font-normal opacity-90">· {new Date(a.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></span>
      <button className="rounded border border-white/70 px-2 py-0.5 text-sm hover:bg-red-800" onClick={() => { onDismiss(a.notification_id); api.post(`/notifications/${a.notification_id}/read`).catch(() => {}) }}>Acknowledge</button>
    </div>)}
  </div>
}

export function BroadcastModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [audience, setAudience] = useState('all'); const [value, setValue] = useState(''); const [priority, setPriority] = useState('emergency')
  const [message, setMessage] = useState(''); const [location, setLocation] = useState(''); const [depts, setDepts] = useState<any[]>([])
  const [error, setError] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null)
  useEffect(() => { if (open) { setError(null); setOk(null); api.get('/admin/departments').then((r) => setDepts(r.data)).catch(() => {}) } }, [open])
  const send = async (e: FormEvent) => {
    e.preventDefault(); setError(null)
    if (priority === 'emergency' && !window.confirm('Send this emergency alert now? Everyone selected will see it immediately.')) return
    try { const r = await api.post('/notifications/broadcast', { audience, value: audience === 'all' ? undefined : value, priority, message, location: location || undefined }); setOk(`Sent to ${r.data.recipients} staff.`); setMessage(''); setLocation('') }
    catch (err) { setError(errorMessage(err)) }
  }
  return <Modal open={open} title="Send staff alert" onClose={onClose}>
    <form onSubmit={send} className="space-y-3">
      <Alert>{error}</Alert><Alert tone="green">{ok}</Alert>
      <Select label="Type" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="emergency">Emergency (banner and sound)</option><option value="high">Important notice</option><option value="normal">General notice</option></Select>
      <Textarea label="Message" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} required placeholder="e.g. Code Blue" />
      <Input label="Location (optional)" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Ward 2, bed 4" />
      <Select label="Send to" value={audience} onChange={(e) => { setAudience(e.target.value); setValue('') }}><option value="all">All staff</option><option value="role">One role</option><option value="department">One department</option></Select>
      {audience === 'role' && <Select label="Role" value={value} onChange={(e) => setValue(e.target.value)} required><option value="">Choose…</option>
        {[['doctor', 'Doctors'], ['nurse', 'Nurses'], ['receptionist', 'Receptionists'], ['pharmacist', 'Pharmacists'], ['lab_technician', 'Lab technicians'], ['hospital_admin', 'Hospital admins']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
      {audience === 'department' && <Select label="Department" value={value} onChange={(e) => setValue(e.target.value)} required><option value="">Choose…</option>{depts.map((x) => <option key={x.department_id} value={x.department_id}>{x.name}</option>)}</Select>}
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Close</Button><Button type="submit" variant={priority === 'emergency' ? 'danger' : 'primary'}>Send alert</Button></div>
    </form>
  </Modal>
}
