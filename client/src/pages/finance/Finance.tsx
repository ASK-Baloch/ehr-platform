import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Table, fmtDate } from '../../components/ui'
import { usd, taxLabel } from '../billing/billing-lib'

/** 1.5.4 finance: daily/weekly reports (F-071), sales tax (F-075), expenses and budgets. */
const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
async function downloadCsv(url: string, params: any, name: string) {
  const r = await api.get(url, { params: { ...params, format: 'csv' }, responseType: 'blob' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = name; a.click()
}

/** Single-series bar chart: net collected per period. */
function Bars({ rows, label }: { rows: { period: string; value: number }[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 720, H = 180, P = { l: 48, r: 8, t: 10, b: 24 }
  const max = Math.max(1, ...rows.map((r) => r.value)); const step = (W - P.l - P.r) / Math.max(1, rows.length); const bw = Math.max(2, step - 2)
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b)
  const ticks = [0, max / 2, max]
  return <figure className="relative">
    <figcaption className="mb-1 text-sm font-medium text-[#191919]">{label}</figcaption>
    <svg style={{ direction: 'ltr' }} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
      {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="#e5e7eb" /><text x={P.l - 4} y={y(t) + 3} fontSize={9} textAnchor="end" fill="#666">{usd(t).replace('.00', '')}</text></g>)}
      {rows.map((r, i) => { const x = P.l + i * step + 1; const h = H - P.b - y(Math.max(0, r.value)); return <g key={r.period} onMouseEnter={() => setHover(i)}>
        <rect x={x - 1} y={P.t} width={step} height={H - P.t - P.b} fill="transparent" />
        {h > 0 && <path d={`M${x},${H - P.b} v${-(h - Math.min(4, h))} q0,-${Math.min(4, h)} ${Math.min(4, bw / 2)},-${Math.min(4, h)} h${bw - 2 * Math.min(4, bw / 2)} q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, h)} v${h - Math.min(4, h)} z`} fill={hover === i ? '#1b64be' : '#257de0'} />}
      </g> })}
      {rows.length > 0 && <><text x={P.l} y={H - 6} fontSize={9} fill="#666">{fmtDate(rows[0].period)}</text><text x={W - P.r} y={H - 6} fontSize={9} fill="#666" textAnchor="end">{fmtDate(rows[rows.length - 1].period)}</text></>}
    </svg>
    {hover != null && <div className="pointer-events-none absolute right-2 top-6 rounded border bg-white px-2 py-1 text-xs shadow">{fmtDate(rows[hover].period)}: <b>{usd(rows[hover].value)}</b></div>}
  </figure>
}

export default function Finance() {
  const can = useCan(); const manage = can('finance.manage')
  const [tab, setTab] = useState<'report' | 'tax' | 'expenses' | 'budgets'>('report')
  const [from, setFrom] = useState(d(-29)); const [to, setTo] = useState(d(0)); const [period, setPeriod] = useState('daily')
  const [rep, setRep] = useState<any>(null); const [tax, setTax] = useState<any>(null); const [expenses, setExpenses] = useState<any[]>([]); const [budgets, setBudgets] = useState<any[]>([]); const [depts, setDepts] = useState<any[]>([])
  const [exp, setExp] = useState<any | null>(null); const [bud, setBud] = useState<any | null>(null); const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setError(null)
    try {
      if (tab === 'report') setRep((await api.get('/finance/reports/financial', { params: { from, to, period } })).data)
      if (tab === 'tax') setTax((await api.get('/finance/reports/tax', { params: { from, to } })).data)
      if (tab === 'expenses') setExpenses((await api.get('/finance/expenses', { params: { from, to } })).data)
      if (tab === 'budgets') setBudgets((await api.get('/finance/budgets')).data)
    } catch (e) { setError(errorMessage(e)) }
  }, [tab, from, to, period])
  useEffect(() => { load() }, [load])
  useEffect(() => { api.get('/admin/departments').then((r) => setDepts(r.data)).catch(() => {}) }, [])
  const save = async (e: FormEvent, url: string, body: any, close: () => void) => { e.preventDefault(); setError(null); try { await api.post(url, Object.fromEntries(Object.entries(body).map(([k, v]) => [k, v === '' ? null : v]))); close(); load() } catch (err) { setError(errorMessage(err)) } }
  const deptSelect = (v: any, on: (x: string) => void) => <Select label="Department" value={v ?? ''} onChange={(e) => on(e.target.value)}><option value="">Facility-wide</option>{depts.map((x) => <option key={x.department_id} value={x.department_id}>{x.name}</option>)}</Select>

  return <div className="space-y-4">
    <PageHeader title="Finance" />
    <div role="tablist" className="flex gap-1 border-b">{([['report', 'Revenue & collections'], ['tax', taxLabel()], ['expenses', 'Expenses'], ['budgets', 'Budgets']] as const).map(([k, l]) =>
      <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === k ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600'}`}>{l}</button>)}</div>
    {tab !== 'budgets' && <div className="flex flex-wrap items-end gap-3"><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      {tab === 'report' && <Select label="Group by" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="daily">Day</option><option value="weekly">Week</option></Select>}
      {tab === 'report' && <Button variant="secondary" onClick={() => downloadCsv('/finance/reports/financial', { from, to, period }, `financial-${period}-${from}-to-${to}.csv`)}>Export CSV</Button>}
      {tab === 'tax' && <Button variant="secondary" onClick={() => downloadCsv('/finance/reports/tax', { from, to }, `sales-tax-${from}-to-${to}.csv`)}>Export CSV</Button>}
      {tab === 'expenses' && manage && <Button onClick={() => setExp({ category: '', amount: '', incurred_on: d(0), description: '', department_id: '' })}>Record expense</Button>}</div>}
    <Alert>{!exp && !bud ? error : null}</Alert>

    {tab === 'report' && rep && <>
      <div className="grid gap-4 sm:grid-cols-4">
        <Card><div className="text-sm text-slate-500">Billed</div><div className="text-2xl font-semibold">{usd(rep.totals.billed)}</div><div className="text-xs text-slate-500">{rep.totals.invoices} invoices</div></Card>
        <Card><div className="text-sm text-slate-500">Collected (net of refunds)</div><div className="text-2xl font-semibold">{usd(rep.totals.net)}</div><div className="text-xs text-slate-500">refunds {usd(rep.totals.refunds)}</div></Card>
        <Card><div className="text-sm text-slate-500">Accounts receivable</div><div className="text-2xl font-semibold">{usd(rep.accounts_receivable)}</div></Card>
        <Card><div className="text-sm text-slate-500">Overdue invoices</div><div className="text-2xl font-semibold">{rep.overdue_count}</div></Card>
      </div>
      <Card><Bars label={`Net collected per ${period === 'weekly' ? 'week' : 'day'}`} rows={rep.rows.map((r: any) => ({ period: r.period, value: r.net }))} /></Card>
      <Card title="Detail">
        <Table rows={rep.rows.filter((r: any) => r.invoices || r.collected || r.refunds)} rowKey={(r: any) => r.period} empty="No activity in this range" columns={[
          { key: 'p', header: period === 'weekly' ? 'Week of' : 'Date', render: (r: any) => fmtDate(r.period) }, { key: 'i', header: 'Invoices', render: (r: any) => r.invoices },
          { key: 'b', header: 'Billed', render: (r: any) => usd(r.billed) }, { key: 't', header: 'Tax', render: (r: any) => usd(r.tax) },
          { key: 'c', header: 'Cash', render: (r: any) => usd(r.cash) }, { key: 'cd', header: 'Card', render: (r: any) => usd(r.card + r.online + r.hsa) }, { key: 'ck', header: 'Check', render: (r: any) => usd(r.check) },
          { key: 'ins', header: 'Insurance', render: (r: any) => usd(r.insurance) }, { key: 'rf', header: 'Refunds', render: (r: any) => r.refunds ? `-${usd(r.refunds)}` : '' }, { key: 'n', header: 'Net', render: (r: any) => <b>{usd(r.net)}</b> }]} />
      </Card></>}

    {tab === 'tax' && tax && <>
      <div className="grid gap-4 sm:grid-cols-4">
        <Card><div className="text-sm text-slate-500">Gross sales</div><div className="text-2xl font-semibold">{usd(tax.summary.gross_sales)}</div></Card>
        <Card><div className="text-sm text-slate-500">Taxable sales</div><div className="text-2xl font-semibold">{usd(tax.summary.taxable_sales)}</div></Card>
        <Card><div className="text-sm text-slate-500">Non-taxable (medical services)</div><div className="text-2xl font-semibold">{usd(tax.summary.non_taxable_sales)}</div></Card>
        <Card><div className="text-sm text-slate-500">{taxLabel()} collected</div><div className="text-2xl font-semibold">{usd(tax.summary.tax_collected)}</div></Card>
      </div>
      <Table rows={tax.rows} rowKey={(r: any) => r.tax_rate_percent} empty="No taxable sales in this range" columns={[
        { key: 'r', header: 'Rate', render: (r: any) => `${r.tax_rate_percent}%` }, { key: 'l', header: 'Lines', render: (r: any) => r.lines },
        { key: 's', header: 'Taxable sales', render: (r: any) => usd(r.taxable_sales) }, { key: 't', header: 'Tax collected', render: (r: any) => usd(r.tax_collected) }]} />
      <p className="text-xs text-slate-500">{/gst/i.test(taxLabel()) ? 'Check which services are taxable and the current GST/sales tax rates with FBR and your provincial revenue authority.' : "Most medical services are exempt from state sales tax; taxable lines are usually over-the-counter items. Confirm rates with your state's revenue department."}</p></>}

    {tab === 'expenses' && <Table rows={expenses} rowKey={(e: any) => e.expense_id} empty="No expenses in this range" columns={[
      { key: 'd', header: 'Date', render: (e: any) => fmtDate(e.incurred_on) }, { key: 'c', header: 'Category', render: (e: any) => e.category }, { key: 'dp', header: 'Department', render: (e: any) => e.Department?.name ?? 'Facility-wide' },
      { key: 'ds', header: 'Description', render: (e: any) => e.description ?? '' }, { key: 'a', header: 'Amount', render: (e: any) => usd(e.amount) }, { key: 'b', header: 'Recorded by', render: (e: any) => e.recorder?.full_name },
      { key: 'x', header: '', render: (e: any) => manage && <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Delete this expense?')) { await api.delete(`/finance/expenses/${e.expense_id}`); load() } }}>Delete</Button> }]} />}

    {tab === 'budgets' && <>
      {manage && <Button onClick={() => setBud({ category: '', amount: '', period_start: `${new Date().getFullYear()}-01-01`, period_end: `${new Date().getFullYear()}-12-31`, department_id: '' })}>Add budget</Button>}
      <Table rows={budgets} rowKey={(b: any) => b.budget_id} empty="No budgets" columns={[
        { key: 'c', header: 'Category', render: (b: any) => b.category }, { key: 'dp', header: 'Department', render: (b: any) => b.Department?.name ?? 'Facility-wide' },
        { key: 'p', header: 'Period', render: (b: any) => `${fmtDate(b.period_start)} – ${fmtDate(b.period_end)}` }, { key: 'a', header: 'Budget', render: (b: any) => usd(b.amount) },
        { key: 's', header: 'Spent', render: (b: any) => usd(b.spent) },
        { key: 'u', header: 'Used', render: (b: any) => <div className="flex items-center gap-2"><div className="h-2 w-28 overflow-hidden rounded bg-slate-100"><div className={`h-full ${b.over_budget ? 'bg-[#dc3c3d]' : 'bg-[#257de0]'}`} style={{ width: `${Math.min(100, b.used_percent)}%` }} /></div>
          <span className="text-xs">{b.used_percent}%</span>{b.over_budget && <Badge tone="red">⚠ over budget</Badge>}</div> },
        { key: 'x', header: '', render: (b: any) => manage && <Button size="sm" variant="ghost" onClick={async () => { if (window.confirm('Delete this budget?')) { await api.delete(`/finance/budgets/${b.budget_id}`); load() } }}>Delete</Button> }]} /></>}

    <Modal open={!!exp} title="Record expense" onClose={() => setExp(null)}>
      {exp && <form className="space-y-3" onSubmit={(e) => save(e, '/finance/expenses', exp, () => setExp(null))}><Alert>{error}</Alert>
        <Input label="Category *" list="exp-cats" value={exp.category} onChange={(e) => setExp({ ...exp, category: e.target.value })} required />
        <datalist id="exp-cats">{['Salaries', 'Supplies', 'Pharmaceuticals', 'Utilities', 'Rent', 'Equipment', 'Maintenance', 'IT & software', 'Insurance', 'Other'].map((c) => <option key={c} value={c} />)}</datalist>
        <div className="grid grid-cols-2 gap-3"><Input label="Amount ($) *" type="number" step="0.01" value={exp.amount} onChange={(e) => setExp({ ...exp, amount: e.target.value })} required />
          <Input label="Date *" type="date" value={exp.incurred_on} onChange={(e) => setExp({ ...exp, incurred_on: e.target.value })} required /></div>
        {deptSelect(exp.department_id, (v) => setExp({ ...exp, department_id: v }))}
        <Input label="Description" value={exp.description} onChange={(e) => setExp({ ...exp, description: e.target.value })} />
        <Button type="submit">Save</Button></form>}
    </Modal>
    <Modal open={!!bud} title="Add budget" onClose={() => setBud(null)}>
      {bud && <form className="space-y-3" onSubmit={(e) => save(e, '/finance/budgets', bud, () => setBud(null))}><Alert>{error}</Alert>
        <Input label="Category *" list="exp-cats" value={bud.category} onChange={(e) => setBud({ ...bud, category: e.target.value })} required hint="Matches expenses with the same category" />
        <datalist id="exp-cats">{['Salaries', 'Supplies', 'Pharmaceuticals', 'Utilities', 'Rent', 'Equipment', 'Maintenance', 'IT & software', 'Insurance', 'Other'].map((c) => <option key={c} value={c} />)}</datalist>
        {deptSelect(bud.department_id, (v) => setBud({ ...bud, department_id: v }))}
        <div className="grid grid-cols-3 gap-3"><Input label="Amount ($) *" type="number" step="0.01" value={bud.amount} onChange={(e) => setBud({ ...bud, amount: e.target.value })} required />
          <Input label="From" type="date" value={bud.period_start} onChange={(e) => setBud({ ...bud, period_start: e.target.value })} /><Input label="To" type="date" value={bud.period_end} onChange={(e) => setBud({ ...bud, period_end: e.target.value })} /></div>
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}
