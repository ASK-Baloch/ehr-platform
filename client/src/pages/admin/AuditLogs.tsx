import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { Badge, Card, Input, PageHeader, Pager, Select, Table, fmtDateTime } from '../../components/ui'

export default function AuditLogs() {
  const [rows, setRows] = useState<any[]>([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1)
  const [f, setF] = useState({ action: '', success: '', from: '', to: '' })
  const load = useCallback(async () => {
    const params: any = { page }
    for (const [k, v] of Object.entries(f)) if (v) params[k] = v
    const r = await api.get('/admin/audit-logs', { params }); setRows(r.data.rows); setTotal(r.data.total)
  }, [f, page])
  useEffect(() => { load() }, [load])
  const set = (k: string) => (e: any) => { setF({ ...f, [k]: e.target.value }); setPage(1) }
  return <div className="space-y-4">
    <PageHeader title="Audit logs" subtitle="Every sign-in, record access and change, kept for 7 years" />
    <Card>
      <div className="mb-3 grid gap-3 sm:grid-cols-4">
        <Input label="Action contains" value={f.action} onChange={set('action')} placeholder="e.g. LOGIN" />
        <Select label="Result" value={f.success} onChange={set('success')}><option value="">All</option><option value="false">Failures only</option></Select>
        <Input label="From" type="date" value={f.from} onChange={set('from')} />
        <Input label="To" type="date" value={f.to} onChange={set('to')} />
      </div>
      <Table rows={rows} rowKey={(r) => r.audit_log_id} columns={[
        { key: 'created_at', header: 'When', render: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.created_at)}</span> },
        { key: 'user', header: 'User', render: (r) => r.User ? `${r.User.full_name} (${r.User.username})` : <span className="text-slate-400">unknown</span> },
        { key: 'action', header: 'Action', render: (r) => <span className="font-mono text-xs">{r.action}</span> },
        { key: 'entity', header: 'Record', render: (r) => `${r.entity_type}${r.entity_id ? ' #' + r.entity_id : ''}` },
        { key: 'ip', header: 'IP', render: (r) => r.ip_address ?? '—' },
        { key: 'success', header: 'Result', render: (r) => r.success ? <Badge tone="green">ok</Badge> : <Badge tone="red">failed</Badge> },
        { key: 'details', header: 'Details', render: (r) => r.details ? <code className="text-xs text-slate-600">{JSON.stringify(r.details).slice(0, 120)}</code> : '' },
      ]} />
      <Pager page={page} pageSize={25} total={total} onPage={setPage} />
    </Card>
  </div>
}
