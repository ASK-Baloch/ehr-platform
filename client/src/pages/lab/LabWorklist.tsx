import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { io } from 'socket.io-client'
import { Alert, Badge, Button, Input, Modal, PageHeader, Select, Table, Textarea, fmtDateTime } from '../../components/ui'

/** UC-13 lab technician work list: STAT first, specimen collection, result entry / report upload, critical flags. */
export const PRIORITY_TONE: Record<string, 'red' | 'amber' | 'slate'> = { stat: 'red', urgent: 'amber', routine: 'slate' }
export const STATUS_TONE: Record<string, 'blue' | 'amber' | 'green' | 'slate' | 'red'> = { ordered: 'blue', collected: 'amber', in_progress: 'amber', completed: 'green', cancelled: 'slate' }
export function ResultCell({ o }: { o: any }) {
  const r = o.LabResult
  if (!r) return <span className="text-slate-400">—</span>
  return <span className={r.is_critical ? 'font-semibold text-red-700' : r.is_abnormal ? 'font-semibold text-amber-700' : ''}>
    {r.is_critical && '‼ '}{r.result_value ?? ''}{r.result_value && o.LabTest.unit ? ` ${o.LabTest.unit}` : ''}{r.is_critical ? ' CRITICAL' : r.is_abnormal ? ' (abnormal)' : ''}
    {r.result_text && <span className="block max-w-xs truncate font-normal text-slate-600">{r.result_text}</span>}
  </span>
}
const fileToDataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f) })

export default function LabWorklist() {
  const [status, setStatus] = useState('pending'); const [rows, setRows] = useState<any[]>([])
  const [entry, setEntry] = useState<any | null>(null); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)
  const load = useCallback(() => api.get('/lab/orders', { params: { status } }).then((r) => setRows(r.data)), [status])
  useEffect(() => { load() }, [load])
  useEffect(() => { const s = io({ path: '/api/socket.io', withCredentials: true }); s.on('lab:new', () => load()); return () => { s.disconnect() } }, [load])

  async function act(fn: () => Promise<unknown>, ok: string) { setError(null); try { await fn(); setNotice(ok); load() } catch (e) { setError(errorMessage(e)) } }
  async function save(e: FormEvent, complete: boolean) {
    e.preventDefault(); setError(null)
    try {
      const report = entry.file ? await fileToDataUrl(entry.file) : undefined
      const r = await api.post(`/lab/orders/${entry.order.lab_order_id}/result`, { result_value: entry.result_value || null, result_text: entry.result_text || null, report, mark_critical: entry.mark_critical, complete })
      setEntry(null); setNotice(complete ? (r.data.LabResult.is_critical ? 'Result completed. CRITICAL value: the ordering doctor has been alerted.' : 'Result completed and released to the doctor.') : 'Result saved; order stays in progress.'); load()
    } catch (err) { setError(errorMessage(err)) }
  }
  const t = entry?.order.LabTest

  return <div className="space-y-4">
    <PageHeader title="Lab work list" subtitle="STAT orders first. New orders appear automatically." actions={
      <Select label="Show" value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">Pending</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="all">All</option></Select>} />
    <Alert tone="green">{notice}</Alert><Alert>{!entry ? error : null}</Alert>
    <Table rows={rows} rowKey={(o: any) => o.lab_order_id} empty="No orders" columns={[
      { key: 'pr', header: 'Priority', render: (o: any) => <Badge tone={PRIORITY_TONE[o.priority]}>{o.priority.toUpperCase()}</Badge> },
      { key: 'id', header: 'Req #', render: (o: any) => <span className="font-mono text-xs">LAB-{String(o.lab_order_id).padStart(6, '0')}</span> },
      { key: 'p', header: 'Patient', render: (o: any) => { const p = o.Visit.MedicalRecord.Patient; return <><b>{p.full_name}</b> <span className="font-mono text-xs text-slate-500">{p.mrn}</span></> } },
      { key: 't', header: 'Test', render: (o: any) => <>{o.LabTest.test_name}{o.instructions && <div className="text-xs text-slate-500">{o.instructions}</div>}</> },
      { key: 'd', header: 'Ordered', render: (o: any) => <>{fmtDateTime(o.ordered_at)}<div className="text-xs text-slate-500">{o.doctor?.full_name}</div></> },
      { key: 's', header: 'Status', render: (o: any) => <Badge tone={STATUS_TONE[o.status]}>{o.status.replace('_', ' ')}</Badge> },
      { key: 'r', header: 'Result', render: (o: any) => <ResultCell o={o} /> },
      { key: 'x', header: '', render: (o: any) => <div className="flex flex-wrap justify-end gap-1">
        <Button size="sm" variant="ghost" onClick={() => openBlob(`/lab/orders/${o.lab_order_id}/requisition.pdf`)}>Requisition</Button>
        {o.status === 'ordered' && <Button size="sm" variant="secondary" onClick={() => act(() => api.post(`/lab/orders/${o.lab_order_id}/collect`), 'Specimen collected.')}>Collected</Button>}
        {['ordered', 'collected', 'in_progress'].includes(o.status) && <Button size="sm" onClick={() => { setError(null); setEntry({ order: o, result_value: o.LabResult?.result_value ?? '', result_text: o.LabResult?.result_text ?? '', file: null, mark_critical: false }) }}>Enter result</Button>}
        {o.LabResult?.report_file_url && <Button size="sm" variant="ghost" onClick={() => openBlob(`/lab/orders/${o.lab_order_id}/report`)}>Report</Button>}
      </div> }]} />

    <Modal open={!!entry} title={entry ? `${t.test_name} — ${entry.order.Visit.MedicalRecord.Patient.full_name}` : ''} onClose={() => setEntry(null)}>
      {entry && <form onSubmit={(e) => save(e, true)} className="space-y-3"><Alert>{error}</Alert>
        <p className="text-sm text-slate-600">Reference: {t.reference_range ?? '—'}{t.critical_low != null || t.critical_high != null ? ` · critical ${[t.critical_low != null && `≤ ${t.critical_low}`, t.critical_high != null && `≥ ${t.critical_high}`].filter(Boolean).join(' or ')}` : ''}{t.loinc_code ? ` · LOINC ${t.loinc_code}` : ''}</p>
        <Input label={`Result value${t.unit ? ` (${t.unit})` : ''}`} inputMode={t.unit ? 'decimal' : undefined} value={entry.result_value} onChange={(e) => setEntry({ ...entry, result_value: e.target.value })} />
        <Textarea label="Interpretation / narrative" rows={3} value={entry.result_text} onChange={(e) => setEntry({ ...entry, result_text: e.target.value })} />
        <Input label="Upload report (PDF or image)" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setEntry({ ...entry, file: e.target.files?.[0] ?? null })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={entry.mark_critical} onChange={(e) => setEntry({ ...entry, mark_critical: e.target.checked })} /> Mark as critical (for text results)</label>
        <div className="flex gap-2"><Button type="button" variant="secondary" onClick={(e) => save(e as any, false)}>Save, not complete</Button><Button type="submit">Complete and release</Button></div>
      </form>}
    </Modal>
  </div>
}
