import { useCallback, useEffect, useState } from 'react'
import { api, errorMessage } from '../lib/api'
import { Alert, Badge, Button, Card, Input, Modal, Table, fmtDate, fmtDateTime } from './ui'

/** UC-20 privacy consent: current state per category, grant/withdraw with a timestamp, full history (F-082). */
export default function ConsentPanel({ patientId, canEdit, self }: { patientId: number; canEdit: boolean; self?: boolean }) {
  const [data, setData] = useState<any>(null); const [error, setError] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null)
  const [edit, setEdit] = useState<any | null>(null)
  const load = useCallback(() => api.get(`/compliance/patients/${patientId}/consents`).then((r) => setData(r.data)).catch((e) => setError(errorMessage(e))), [patientId])
  useEffect(() => { load() }, [load])
  const save = async (c: any, granted: boolean, extra: { expires_at?: string; notes?: string } = {}) => {
    setError(null); setOk(null)
    try {
      await api.post(`/compliance/patients/${patientId}/consents`, { consent_type: c.code, is_granted: granted, expected_consent_id: c.record?.consent_id ?? null, ...extra })
      setOk(`${c.label}: ${granted ? 'granted' : 'withdrawn'}.`); setEdit(null); load()
    } catch (e: any) {
      if (e?.response?.status === 409) { setError(`${errorMessage(e)} The list below now shows the latest state.`); setEdit(null); load() } else setError(errorMessage(e))
    }
  }
  if (!data) return <p className="text-sm text-slate-500">{error ?? 'Loading…'}</p>
  return <div className="space-y-4">
    <Alert>{error}</Alert><Alert tone="green">{ok}</Alert>
    <Card title={self ? 'Your privacy choices' : 'Privacy consent'}>
      <ul className="divide-y">{data.current.map((c: any) => <li key={c.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div><div className="text-sm font-medium">{c.label}{c.required && <span className="ms-1 text-xs font-normal text-slate-500">(required for care)</span>}</div>
          <div className="text-xs text-slate-500">{c.recorded ? `${c.record.is_granted ? 'Granted' : 'Withdrawn'} ${fmtDateTime(c.record.recorded_at)}${c.record.expires_at ? ` · expires ${fmtDate(c.record.expires_at)}` : ''}` : c.defaultGranted ? 'Not recorded — allowed by default' : 'Not recorded'}{c.expired ? ' · expired' : ''}</div></div>
        <div className="flex items-center gap-2">
          <Badge tone={c.granted ? 'green' : c.recorded ? 'red' : 'slate'}>{c.granted ? 'Yes' : c.recorded ? 'No' : 'Not given'}</Badge>
          {canEdit && (c.granted
            ? <Button size="sm" variant="secondary" onClick={() => save(c, false)}>Withdraw</Button>
            : <Button size="sm" onClick={() => (self ? save(c, true) : setEdit(c))}>Grant</Button>)}
        </div></li>)}</ul>
    </Card>
    <Card title="History"><Table rowKey={(h: any) => h.consent_id} rows={data.history} empty="No consent recorded yet" columns={[
      { key: 'recorded_at', header: 'When', render: (h: any) => fmtDateTime(h.recorded_at) },
      { key: 'consent_type', header: 'Consent', render: (h: any) => data.current.find((c: any) => c.code === h.consent_type)?.label ?? h.consent_type },
      { key: 'is_granted', header: 'Choice', render: (h: any) => <Badge tone={h.is_granted ? 'green' : 'red'}>{h.is_granted ? 'Granted' : 'Withdrawn'}</Badge> },
      { key: 'recorder', header: 'Recorded by', render: (h: any) => h.recorder?.full_name ?? '—' }, { key: 'notes', header: 'Notes', render: (h: any) => h.notes ?? '' }]} /></Card>
    <GrantModal c={edit} onClose={() => setEdit(null)} onSave={(x) => save(edit, true, x)} />
  </div>
}

function GrantModal({ c, onClose, onSave }: { c: any; onClose: () => void; onSave: (x: { expires_at?: string; notes?: string }) => void }) {
  const [expires, setExpires] = useState(''); const [notes, setNotes] = useState('')
  useEffect(() => { setExpires(''); setNotes('') }, [c])
  return <Modal open={!!c} title={`Record consent: ${c?.label ?? ''}`} onClose={onClose}>
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); onSave({ expires_at: expires || undefined, notes: notes || undefined }) }}>
      <p className="text-sm text-slate-600">Confirm the patient has agreed (signed form or verbal consent witnessed by you).</p>
      <Input label="Expires (optional)" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
      <Input label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Signed form scanned" />
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit">Record consent</Button></div>
    </form>
  </Modal>
}
