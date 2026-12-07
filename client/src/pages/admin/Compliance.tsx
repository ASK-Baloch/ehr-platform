import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Pager, Select, Table, Textarea, fmtDateTime } from '../../components/ui'
import { Stat } from '../../components/Charts'

/** Security & compliance (spec 2.2.7, UC-21): alerts, compliance report, consent coverage, backups, retention, delivery log. */
type Tab = 'alerts' | 'report' | 'consent' | 'backups' | 'retention' | 'deliveries'
const RULES: Record<string, string> = { mass_access: 'Many records opened', after_hours: 'After-hours access', failed_logins: 'Failed sign-in burst', bulk_export: 'Bulk export', access_denied: 'Repeated access denied' }
const SEV: Record<string, 'red' | 'amber' | 'slate'> = { high: 'red', medium: 'amber', low: 'slate' }
const STATUS_TONE: Record<string, 'red' | 'amber' | 'green' | 'slate'> = { open: 'red', acknowledged: 'amber', resolved: 'green', false_positive: 'slate', pass: 'green', warn: 'amber', fail: 'red', sent: 'green', failed: 'red', abandoned: 'slate', success: 'green', running: 'amber' }
const d = (offset: number) => { const x = new Date(); x.setDate(x.getDate() + offset); return x.toLocaleDateString('en-CA') }
const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)

export default function Compliance() {
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const tabs = ([['alerts', 'Security alerts', can('audit.view')], ['report', 'Compliance report', can('audit.view', 'compliance.manage')], ['consent', 'Consent coverage', can('audit.view', 'compliance.manage')],
    ['backups', 'Backups', can('compliance.manage', 'settings.manage')], ['retention', 'Data retention', can('compliance.manage')], ['deliveries', 'Message delivery', can('compliance.manage', 'settings.manage')]] as [Tab, string, boolean][]).filter((t) => t[2])
  const tab = (tabs.find((t) => t[0] === params.get('tab'))?.[0] ?? tabs[0]?.[0]) as Tab
  const [error, setError] = useState<string | null>(null)
  return <div className="space-y-4">
    <PageHeader title="Security & compliance" subtitle="HIPAA safeguards: audit review, consent, backups and retention" />
    <div role="tablist" className="flex flex-wrap gap-1 border-b">{tabs.map(([k, l]) =>
      <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setError(null); setParams({ tab: k }) }} className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === k ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600'}`}>{l}</button>)}</div>
    <Alert>{error}</Alert>
    {tab === 'alerts' && <Alerts onError={setError} />}
    {tab === 'report' && <Report onError={setError} />}
    {tab === 'consent' && <ConsentCoverage onError={setError} />}
    {tab === 'backups' && <Backups onError={setError} canRun={can('settings.manage')} />}
    {tab === 'retention' && <Retention onError={setError} />}
    {tab === 'deliveries' && <Deliveries onError={setError} />}
  </div>
}

function Alerts({ onError }: { onError: (e: string | null) => void }) {
  const [status, setStatus] = useState('open'); const [page, setPage] = useState(1); const [data, setData] = useState<any>(null); const [review, setReview] = useState<any | null>(null)
  const load = useCallback(() => api.get('/compliance/alerts', { params: { status, page } }).then((r) => setData(r.data)).catch((e) => onError(errorMessage(e))), [status, page, onError])
  useEffect(() => { load() }, [load])
  const scan = async () => { try { const r = await api.post('/compliance/alerts/scan'); onError(null); alert_(`Scan finished: ${r.data.created} new alert(s).`); load() } catch (e) { onError(errorMessage(e)) } }
  const [note, alert_] = useState<string | null>(null)
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Select label="Show" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}>
        <option value="open">Open ({data?.counts?.open ?? 0})</option><option value="acknowledged">Acknowledged ({data?.counts?.acknowledged ?? 0})</option><option value="closed">Closed</option><option value="all">All</option></Select>
      <div className="flex gap-2"><Button variant="secondary" onClick={scan}>Scan now</Button><a className="rounded-md border border-slate-300 px-3 py-2 text-sm" href="/admin/audit">Open audit log</a></div>
    </div>
    <Alert tone="green">{note}</Alert>
    <Card><Table rowKey={(a: any) => a.alert_id} rows={data?.rows ?? []} empty="No alerts. The system checks the audit trail every 5 minutes." onRowClick={(a: any) => setReview(a)} columns={[
      { key: 'created_at', header: 'Detected', render: (a: any) => fmtDateTime(a.created_at) },
      { key: 'severity', header: 'Severity', render: (a: any) => <Badge tone={SEV[a.severity]}>{a.severity}</Badge> },
      { key: 'rule', header: 'Pattern', render: (a: any) => RULES[a.rule] ?? a.rule },
      { key: 'summary', header: 'What happened', render: (a: any) => <span className="text-sm">{a.summary}</span> },
      { key: 'status', header: 'Status', render: (a: any) => <Badge tone={STATUS_TONE[a.status]}>{a.status.replace('_', ' ')}</Badge> },
      { key: 'review', header: '', render: (a: any) => <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setReview(a) }}>Review</Button> }]} />
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}</Card>
    <ReviewModal alert={review} onClose={() => setReview(null)} onSaved={() => { setReview(null); load() }} onError={onError} />
  </div>
}

function ReviewModal({ alert, onClose, onSaved, onError }: { alert: any; onClose: () => void; onSaved: () => void; onError: (e: string | null) => void }) {
  const [status, setStatus] = useState('acknowledged'); const [notes, setNotes] = useState(''); const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setStatus(alert?.status === 'open' ? 'acknowledged' : alert?.status ?? 'acknowledged'); setNotes(alert?.review_notes ?? ''); setErr(null) }, [alert])
  if (!alert) return null
  const save = async () => { try { await api.put(`/compliance/alerts/${alert.alert_id}`, { status, review_notes: notes }); onError(null); onSaved() } catch (e) { setErr(errorMessage(e)) } }
  const auditLink = alert.user_id ? `/admin/audit?userId=${alert.user_id}` : null
  return <Modal open title="Review security alert" onClose={onClose}>
    <div className="space-y-3 text-sm">
      <p><Badge tone={SEV[alert.severity]}>{alert.severity}</Badge> <b>{RULES[alert.rule] ?? alert.rule}</b> · {fmtDateTime(alert.created_at)}</p>
      <p>{alert.summary}</p>
      {alert.User && <p>User: {alert.User.full_name} ({alert.User.username}){auditLink && <> · <a className="text-brand-700 underline" href={auditLink}>see their activity</a></>}</p>}
      {alert.ip_address && <p>IP address: {alert.ip_address}</p>}
      {alert.reviewer && <p className="text-slate-600">Last reviewed by {alert.reviewer.full_name} {fmtDateTime(alert.reviewed_at)}</p>}
      <Alert>{err}</Alert>
      <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="open">Open</option><option value="acknowledged">Acknowledged (investigating)</option><option value="resolved">Resolved</option><option value="false_positive">False positive</option></Select>
      <Textarea label="Findings" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What you checked and what you found (required to close)" />
      <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save review</Button></div>
    </div>
  </Modal>
}

function Report({ onError }: { onError: (e: string | null) => void }) {
  const [from, setFrom] = useState(d(-29)); const [to, setTo] = useState(d(0)); const [r, setR] = useState<any>(null)
  useEffect(() => { api.get('/compliance/report', { params: { from, to } }).then((x) => setR(x.data)).catch((e) => onError(errorMessage(e))) }, [from, to, onError])
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3"><div className="flex gap-3"><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      <div className="flex gap-2"><Button variant="secondary" onClick={() => openBlob(`/compliance/report?from=${from}&to=${to}&format=csv`, `compliance-${from}-to-${to}.csv`)}>CSV</Button><Button onClick={() => openBlob(`/compliance/report?from=${from}&to=${to}&format=pdf`)}>PDF report</Button></div></div>
    {r && <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Checks passed" value={`${r.summary.pass} of ${r.checks.length}`} hint={`${r.summary.warn} need attention, ${r.summary.fail} failing`} tone={r.summary.fail || r.summary.warn ? 'warn' : undefined} />
        <Stat label="Failed sign-ins" value={r.events.failed_logins} hint={`${r.events.lockouts} lockouts`} />
        <Stat label="Patient records accessed" value={r.events.patients_accessed} hint={`${r.events.exports} exports or printouts`} />
        <Stat label="Open security alerts" value={r.open_alerts} tone={r.open_alerts ? 'warn' : undefined} />
      </div>
      <Card title="Safeguard checks"><Table rowKey={(c: any) => c.requirement} rows={r.checks} columns={[
        { key: 'status', header: 'Result', render: (c: any) => <Badge tone={STATUS_TONE[c.status]}>{c.status === 'pass' ? 'Pass' : c.status === 'warn' ? 'Attention' : 'Fail'}</Badge> },
        { key: 'area', header: 'Area' }, { key: 'requirement', header: 'Requirement' }, { key: 'detail', header: 'Detail', render: (c: any) => <span className="text-sm text-slate-700">{c.detail}</span> }]} /></Card>
      <Card title="Background jobs"><Table rowKey={(j: any) => j.job} rows={r.jobs} empty="No jobs have run yet" columns={[{ key: 'job', header: 'Job' }, { key: 'last_run_at', header: 'Last run', render: (j: any) => fmtDateTime(j.last_run_at) }, { key: 'last_status', header: 'Result', render: (j: any) => <Badge tone={j.last_status === 'ok' ? 'green' : 'red'}>{j.last_status}</Badge> }]} /></Card>
    </>}
  </div>
}

function ConsentCoverage({ onError }: { onError: (e: string | null) => void }) {
  const [r, setR] = useState<any>(null)
  useEffect(() => { api.get('/compliance/consents/summary').then((x) => setR(x.data)).catch((e) => onError(errorMessage(e))) }, [onError])
  if (!r) return null
  return <Card title={`Consent on file across ${r.patients} patients`}><Table rowKey={(t: any) => t.code} rows={r.types} columns={[
    { key: 'label', header: 'Consent' }, { key: 'granted', header: 'Granted', render: (t: any) => `${t.granted} (${r.patients ? Math.round((100 * t.granted) / r.patients) : 0}%)` },
    { key: 'withdrawn', header: 'Withdrawn' }, { key: 'none', header: 'Not recorded', render: (t: any) => r.patients - t.recorded },
    { key: 'defaultGranted', header: 'If not recorded', render: (t: any) => (t.defaultGranted ? 'Allowed' : 'Not allowed') }]} /></Card>
}

function Backups({ onError, canRun }: { onError: (e: string | null) => void; canRun: boolean }) {
  const [r, setR] = useState<any>(null); const [busy, setBusy] = useState(false)
  const load = useCallback(() => api.get('/compliance/backups').then((x) => setR(x.data)).catch((e) => onError(errorMessage(e))), [onError])
  useEffect(() => { load() }, [load])
  const run = async () => { setBusy(true); onError(null); try { await api.post('/compliance/backups') } catch (e) { onError(errorMessage(e)) } setBusy(false); load() }
  return <Card title="Database backups" actions={canRun && <Button onClick={run} disabled={busy}>{busy ? 'Backing up…' : 'Back up now'}</Button>}>
    {r && <p className="mb-3 text-sm text-slate-600">{r.settings.enabled ? `Automatic backup every day after ${r.settings.hour}:00 (${r.settings.timezone}).` : 'Automatic backups are turned off in Settings.'} Files are compressed and encrypted (AES-256) and kept for {r.settings.retention_days} days.</p>}
    <Table rowKey={(b: any) => b.backup_id} rows={r?.rows ?? []} empty="No backups yet" columns={[
      { key: 'started_at', header: 'Started', render: (b: any) => fmtDateTime(b.started_at) }, { key: 'kind', header: 'Type', render: (b: any) => (b.kind === 'manual' ? `Manual${b.requester ? ` (${b.requester.full_name})` : ''}` : 'Scheduled') },
      { key: 'status', header: 'Result', render: (b: any) => <Badge tone={b.deleted_at ? 'slate' : STATUS_TONE[b.status]}>{b.deleted_at ? 'expired, deleted' : b.status}</Badge> },
      { key: 'size_bytes', header: 'Size', render: (b: any) => (b.size_bytes ? bytes(Number(b.size_bytes)) : '—') }, { key: 'file_name', header: 'File', render: (b: any) => <span className="font-mono text-xs">{b.file_name}</span> },
      { key: 'error', header: '', render: (b: any) => (b.error ? <span className="text-xs text-red-700">{b.error.slice(0, 120)}</span> : '') }]} />
  </Card>
}

function Retention({ onError }: { onError: (e: string | null) => void }) {
  const [r, setR] = useState<any>(null); const [done, setDone] = useState<any>(null)
  const load = useCallback(() => api.get('/compliance/retention').then((x) => setR(x.data)).catch((e) => onError(errorMessage(e))), [onError])
  useEffect(() => { load() }, [load])
  const run = async () => { if (!window.confirm('Permanently delete the records listed as past their retention period?')) return
    try { setDone((await api.post('/compliance/retention/run')).data); load() } catch (e) { onError(errorMessage(e)) } }
  if (!r) return null
  return <Card title="Data retention policy" actions={<Button variant="danger" onClick={run}>Apply now</Button>}>
    <Table rowKey={(x: any) => x.type} rows={[
      { type: 'Patient records', period: 'Permanent', due: 'Never deleted' },
      { type: 'Audit logs', period: `${r.policy.audit_log_years} years`, due: `${r.eligible.audit_logs} past retention` },
      { type: 'Session logs', period: `${r.policy.session_log_years} year(s)`, due: `${r.eligible.sessions} past retention` },
      { type: 'Backup files', period: `${r.policy.backup_days} days`, due: 'Removed after each backup' }]}
      columns={[{ key: 'type', header: 'Data' }, { key: 'period', header: 'Kept for' }, { key: 'due', header: 'Now' }]} />
    <p className="mt-3 text-sm text-slate-600">The policy also runs automatically once a day. Periods are changed under Settings (audit logs can't go below 6 years). Last run: {r.last_run?.last_run_at ? fmtDateTime(r.last_run.last_run_at) : 'never'}.</p>
    {done && <Alert tone="green">Deleted {done.audit_logs} audit log(s), {done.sessions} session(s), {done.backups} expired backup(s).</Alert>}
  </Card>
}

function Deliveries({ onError }: { onError: (e: string | null) => void }) {
  const [status, setStatus] = useState('failed'); const [page, setPage] = useState(1); const [r, setR] = useState<any>(null)
  const load = useCallback(() => api.get('/compliance/deliveries', { params: { status, page } }).then((x) => setR(x.data)).catch((e) => onError(errorMessage(e))), [status, page, onError])
  useEffect(() => { load() }, [load])
  const retry = async (row: any) => { try { await api.post(`/compliance/deliveries/${row.outbound_id}/retry`); load() } catch (e) { onError(errorMessage(e)) } }
  return <Card title="SMS and email delivery" actions={<Select label="Show" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1) }}><option value="failed">Failed</option><option value="abandoned">Gave up</option><option value="sent">Sent</option><option value="all">All</option></Select>}>
    <p className="mb-2 text-sm text-slate-600">Failed messages are retried automatically (up to the limit in Settings). Message text is not shown here.</p>
    <Table rowKey={(x: any) => x.outbound_id} rows={r?.rows ?? []} empty="Nothing to show" columns={[
      { key: 'created_at', header: 'When', render: (x: any) => fmtDateTime(x.created_at) }, { key: 'channel', header: 'Channel', render: (x: any) => x.channel.toUpperCase() },
      { key: 'recipient', header: 'To' }, { key: 'related_type', header: 'About', render: (x: any) => x.related_type ?? '—' },
      { key: 'status', header: 'Status', render: (x: any) => <Badge tone={STATUS_TONE[x.status]}>{x.status}</Badge> }, { key: 'attempts', header: 'Tries' },
      { key: 'error', header: 'Error', render: (x: any) => <span className="text-xs">{x.error ?? ''}</span> },
      { key: 'retry', header: '', render: (x: any) => (x.status === 'failed' || x.status === 'abandoned' ? <Button size="sm" variant="secondary" onClick={() => retry(x)}>Retry</Button> : null) }]} />
    {r && <Pager page={r.page} pageSize={r.pageSize} total={r.total} onPage={setPage} />}
  </Card>
}
