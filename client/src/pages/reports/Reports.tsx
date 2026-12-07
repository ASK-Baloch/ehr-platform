import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, PageHeader, Select, Table } from '../../components/ui'
import { ColumnBars, RankBars, Stat, TrendChart } from '../../components/Charts'
import { usd } from '../billing/billing-lib'

/** Reporting & analytics (spec 1.5.5, UC-19): clinical dashboard, disease trends, operations, custom reports, de-identified extract. */
const d = (offset: number) => { const x = new Date(); x.setDate(x.getDate() + offset); return x.toLocaleDateString('en-CA') }
const short = (iso: string) => new Date(iso + (iso.length === 7 ? '-01' : '') + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: iso.length === 7 ? undefined : 'numeric', year: '2-digit' })
const monthLabel = (iso: string) => new Date(iso.slice(0, 7) + '-01T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
type Tab = 'clinical' | 'trends' | 'operations' | 'custom' | 'extract'

export default function Reports() {
  const can = useCan()
  const tabs: [Tab, string][] = [['clinical', 'Clinical performance'], ['trends', 'Disease trends'], ['operations', 'Operations'], ['custom', 'Custom report'], ['extract', 'De-identified data']]
  const allowed = tabs.filter(([k]) => can('reports.view') || k === 'custom')
  const [tab, setTabState] = useState<Tab>(() => { const q = new URLSearchParams(window.location.search).get('tab'); return (allowed.find(([k]) => k === q)?.[0] ?? allowed[0][0]) as Tab })
  const [from, setFrom] = useState(d(-29)); const [to, setTo] = useState(d(0))
  // trends need a longer window than the 30-day operational views
  const setTab = (t: Tab) => { setTabState(t); if (t === 'trends' && from > d(-150)) setFrom(d(-180)) }
  const [error, setError] = useState<string | null>(null)
  return <div className="space-y-4">
    <PageHeader title="Reports & analytics" subtitle="Patient-level output is de-identified; small groups are hidden to protect privacy." />
    <div role="tablist" className="flex flex-wrap gap-1 border-b">{allowed.map(([k, l]) =>
      <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm ${tab === k ? 'border-brand-600 font-medium text-brand-700' : 'border-transparent text-slate-600'}`}>{l}</button>)}</div>
    <div className="flex flex-wrap items-end gap-3">
      <Input label="From" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
      <Input label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
      {tab === 'trends' && <span className="pb-2 text-xs text-slate-500">Tip: trends read best over 6–12 months.</span>}
    </div>
    <Alert>{error}</Alert>
    {tab === 'clinical' && <Clinical from={from} to={to} onError={setError} />}
    {tab === 'trends' && <Trends from={from} to={to} onError={setError} />}
    {tab === 'operations' && <Operations from={from} to={to} onError={setError} />}
    {tab === 'custom' && <Custom from={from} to={to} onError={setError} />}
    {tab === 'extract' && <Extract from={from} to={to} onError={setError} />}
  </div>
}

function useReport(url: string, params: any, onError: (e: string | null) => void) {
  const [data, setData] = useState<any>(null)
  const key = JSON.stringify(params)
  useEffect(() => { onError(null); setData(null); api.get(url, { params: JSON.parse(key) }).then((r) => setData(r.data)).catch((e) => onError(errorMessage(e))) }, [url, key, onError])
  return data
}

function Clinical({ from, to, onError }: { from: string; to: string; onError: (e: string | null) => void }) {
  const r = useReport('/reports/clinical', { from, to }, onError)
  if (!r) return <p className="text-sm text-slate-500">Loading…</p>
  const k = r.kpis
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      <Stat label="Visits" value={k.visits} hint={`${k.opd} OPD · ${k.ipd} IPD · ${k.emergency} ER`} />
      <Stat label="Patients seen" value={k.patients} />
      <Stat label="Notes finalized" value={k.notes_finalized_pct == null ? '—' : `${k.notes_finalized_pct}%`} tone={k.notes_finalized_pct != null && k.notes_finalized_pct < 90 ? 'warn' : undefined} />
      <Stat label="Lab turnaround" value={k.lab_avg_tat_hours == null ? '—' : `${k.lab_avg_tat_hours} h`} hint={`${k.lab_resulted}/${k.lab_orders} resulted`} />
      <Stat label="Critical lab values" value={k.lab_critical} hint={`${k.lab_abnormal} abnormal`} />
      <Stat label="30-day readmissions" value={k.readmission_rate_pct == null ? '—' : `${k.readmission_rate_pct}%`} hint={`${k.readmissions_30d} of ${k.discharges} discharges`} />
      <Stat label="Avg length of stay" value={k.avg_length_of_stay_days == null ? '—' : `${k.avg_length_of_stay_days} d`} />
      <Stat label="Prescriptions" value={k.prescriptions} hint={`${k.prescriptions_signed} signed`} />
      <Stat label="Vitals recorded" value={k.vitals_recorded} hint={`${k.vitals_abnormal} with abnormal values`} />
    </div>
    <Card><TrendChart title="Visits per day" labels={r.series.map((s: any) => short(s.day))} series={[{ name: 'Visits', values: r.series.map((s: any) => s.visits) }]} /></Card>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><RankBars title="Most common new diagnoses (ICD-10 category)" rows={r.top_diagnoses.map((x: any) => ({ label: `${x.code} ${x.name}`, value: x.cases }))} /></Card>
      <Card title="By doctor"><Table rowKey={(x: any) => x.doctor} rows={r.doctors} empty="No visits in this period" columns={[
        { key: 'doctor', header: 'Doctor' }, { key: 'visits', header: 'Visits' }, { key: 'prescriptions', header: 'Prescriptions' }, { key: 'lab_orders', header: 'Lab orders' },
        { key: 'notes_final_pct', header: 'Notes final', render: (x: any) => (x.notes_final_pct == null ? '—' : `${x.notes_final_pct}%`) }]} /></Card>
    </div>
  </div>
}

function Trends({ from, to, onError }: { from: string; to: string; onError: (e: string | null) => void }) {
  const [period, setPeriod] = useState('month'); const [prefix, setPrefix] = useState('')
  const r = useReport('/reports/disease-trends', { from, to, interval: period, prefix, top: 5 }, onError)
  const lbl = period === 'month' ? monthLabel : (x: string) => `Week of ${short(x)}`
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <Select label="Group by" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="month">Month</option><option value="week">Week</option></Select>
      <Input label="ICD-10 starts with (optional)" placeholder="e.g. E11 or J" value={prefix} onChange={(e) => setPrefix(e.target.value)} className="w-40" />
    </div>
    {!r ? <p className="text-sm text-slate-500">Loading…</p> : r.series.length === 0 ? <Card><p className="text-sm text-slate-500">No diagnoses recorded in this period.</p></Card> : <>
      <Card><TrendChart title={`New diagnoses per ${period} for the most common ICD-10 categories`} labels={r.periods.map(lbl)} series={r.series.map((s: any) => ({ name: `${s.code} ${s.name}`, values: s.points }))} /></Card>
      <Card title="Data table"><div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table"><table className="min-w-full text-sm">
        <thead><tr className="border-b text-start"><th className="px-2 py-1">Category</th>{r.periods.map((p: string) => <th key={p} className="px-2 py-1 text-end font-medium">{period === 'month' ? monthLabel(p) : short(p)}</th>)}<th className="px-2 py-1 text-end">Total</th><th className="px-2 py-1 text-end">Patients</th></tr></thead>
        <tbody>{r.series.map((s: any) => <tr key={s.code} className="border-b"><td className="px-2 py-1">{s.code} {s.name}</td>{s.points.map((v: number, i: number) => <td key={i} className="px-2 py-1 text-end">{v}</td>)}<td className="px-2 py-1 text-end font-medium">{s.total}</td><td className="px-2 py-1 text-end">{s.patients}</td></tr>)}</tbody>
      </table></div></Card>
      <Card title="Patients by age group and gender" actions={r.suppressed_cells > 0 && <Badge tone="amber">{r.suppressed_cells} small group(s) hidden</Badge>}>
        <Table rowKey={(x: any) => `${x.code}-${x.age_group}-${x.gender}`} rows={r.demographics} empty="No data" columns={[
          { key: 'code', header: 'ICD-10' }, { key: 'age_group', header: 'Age group' }, { key: 'gender', header: 'Gender' }, { key: 'patients', header: 'Patients' }]} />
        <p className="mt-2 text-xs text-slate-500">Counts under {r.small_cell_threshold} are shown as “&lt;{r.small_cell_threshold}” so individuals can’t be identified.</p>
      </Card></>}
  </div>
}

function Operations({ from, to, onError }: { from: string; to: string; onError: (e: string | null) => void }) {
  const r = useReport('/reports/operations', { from, to }, onError)
  if (!r) return <p className="text-sm text-slate-500">Loading…</p>
  const a = r.appointments
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      <Stat label="Appointments" value={a.total} hint={`${a.walk_ins} walk-ins`} />
      <Stat label="No-show rate" value={a.no_show_rate_pct == null ? '—' : `${a.no_show_rate_pct}%`} tone={a.no_show_rate_pct > 10 ? 'warn' : undefined} />
      <Stat label="Cancellations" value={a.cancellation_rate_pct == null ? '—' : `${a.cancellation_rate_pct}%`} />
      <Stat label="Average wait" value={a.avg_wait_minutes == null ? '—' : `${a.avg_wait_minutes} min`} hint={a.p90_wait_minutes == null ? undefined : `90% seen within ${a.p90_wait_minutes} min`} />
      <Stat label="Medicines dispensed" value={r.pharmacy.dispenses} hint={`${r.pharmacy.low_stock_items ?? 0} items low on stock`} tone={r.pharmacy.low_stock_items ? 'warn' : undefined} />
      {r.finance && <Stat label="Collected" value={usd(r.finance.collected)} hint={`of ${usd(r.finance.billed)} billed${r.finance.collection_rate_pct == null ? '' : ` (${r.finance.collection_rate_pct}%)`}`} />}
    </div>
    <Card><ColumnBars title="Patient arrivals by hour of day (check-ins)" rows={r.arrivals_by_hour.map((h: any) => ({ label: `${h.hour}:00`, value: h.arrivals }))} /></Card>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><RankBars title="Doctor utilization (booked ÷ available time)" valueSuffix="%" rows={r.utilization.filter((u: any) => u.utilization_pct != null).map((u: any) => ({ label: u.doctor, value: u.utilization_pct, note: `${u.booked_minutes} of ${u.available_minutes} minutes, ${u.appointments} appointments` }))} />
        <Table rowKey={(u: any) => u.doctor} rows={r.utilization} columns={[{ key: 'doctor', header: 'Doctor' }, { key: 'appointments', header: 'Appts' }, { key: 'booked_minutes', header: 'Booked min' }, { key: 'available_minutes', header: 'Available min' }]} /></Card>
      <Card title="Bed occupancy (now)"><Table rowKey={(b: any) => b.ward} rows={r.beds} empty="No wards set up" columns={[
        { key: 'ward', header: 'Ward' }, { key: 'ward_type', header: 'Type' }, { key: 'occupied', header: 'Occupied', render: (b: any) => `${b.occupied} / ${b.beds}` },
        { key: 'occupancy_pct', header: 'Occupancy', render: (b: any) => (b.occupancy_pct == null ? '—' : <Badge tone={b.occupancy_pct >= 90 ? 'red' : b.occupancy_pct >= 75 ? 'amber' : 'green'}>{b.occupancy_pct}%</Badge>) }]} />
        <h3 className="mb-1 mt-4 text-sm font-medium">Lab turnaround by priority</h3>
        <Table rowKey={(l: any) => l.priority} rows={r.lab} empty="No lab orders" columns={[{ key: 'priority', header: 'Priority' }, { key: 'orders', header: 'Orders' }, { key: 'resulted', header: 'Resulted' }, { key: 'avg_tat_hours', header: 'Avg hours', render: (l: any) => l.avg_tat_hours ?? '—' }]} /></Card>
    </div>
  </div>
}

function Custom({ from, to, onError }: { from: string; to: string; onError: (e: string | null) => void }) {
  const [datasets, setDatasets] = useState<any[]>([]); const [saved, setSaved] = useState<any[]>([])
  const [ds, setDs] = useState('visits'); const [group, setGroup] = useState<string[]>(['month']); const [metrics, setMetrics] = useState<string[]>(['count']); const [anon, setAnon] = useState(true)
  const [out, setOut] = useState<any>(null); const [name, setName] = useState('')
  const loadSaved = useCallback(() => api.get('/reports/saved').then((r) => setSaved(r.data)).catch(() => {}), [])
  useEffect(() => { api.get('/reports/datasets').then((r) => { setDatasets(r.data); if (r.data[0] && !r.data.find((x: any) => x.key === 'visits')) setDs(r.data[0].key) }); loadSaved() }, [loadSaved])
  const def = datasets.find((x) => x.key === ds)
  const body = { dataset: ds, from, to, group_by: group, metrics, anonymize: anon }
  const run = async (e?: FormEvent) => { e?.preventDefault(); onError(null); try { setOut((await api.post('/reports/custom', body)).data) } catch (err) { onError(errorMessage(err)) } }
  const csv = async () => { onError(null); try { const r = await api.post('/reports/custom?format=csv', body, { responseType: 'blob' }); const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `${ds}-${from}-to-${to}.csv`; a.click() } catch (err) { onError(errorMessage(err)) } }
  const save = async () => { if (!name.trim()) return onError('Name the report first'); try { await api.post('/reports/saved', { name, params: body }); setName(''); loadSaved() } catch (err) { onError(errorMessage(err)) } }
  const toggle = (list: string[], set: (x: string[]) => void, k: string, max: number) => set(list.includes(k) ? list.filter((x) => x !== k) : list.length < max ? [...list, k] : list)
  return <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
    <Card title="Build a report"><form onSubmit={run} className="space-y-3">
      <Select label="Data" value={ds} onChange={(e) => { setDs(e.target.value); setGroup(['month']); setMetrics(['count']); setOut(null) }}>{datasets.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>
      {def && <fieldset><legend className="mb-1 text-sm font-medium">Group by (up to 3)</legend><div className="flex flex-wrap gap-1.5">{def.dims.map((g: any) =>
        <label key={g.key} className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${group.includes(g.key) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300'}`}>
          <input type="checkbox" className="sr-only" checked={group.includes(g.key)} onChange={() => toggle(group, setGroup, g.key, 3)} />{g.label}</label>)}</div></fieldset>}
      {def && <fieldset><legend className="mb-1 text-sm font-medium">Measures</legend><div className="flex flex-wrap gap-1.5">{def.metrics.map((m: any) =>
        <label key={m.key} className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs ${metrics.includes(m.key) ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-slate-300'}`}>
          <input type="checkbox" className="sr-only" checked={metrics.includes(m.key)} onChange={() => toggle(metrics, setMetrics, m.key, 4)} />{m.label}</label>)}</div></fieldset>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={anon} onChange={(e) => setAnon(e.target.checked)} />
        <span>De-identify <span className="block text-xs text-slate-500">Hides groups under 11 people and leaves out patients who opted out of research.</span></span></label>
      <div className="flex gap-2"><Button type="submit" disabled={!metrics.length}>Run</Button><Button type="button" variant="secondary" onClick={csv} disabled={!metrics.length}>Download CSV</Button></div>
      <div className="flex items-end gap-2 border-t pt-3"><Input label="Save as" value={name} onChange={(e) => setName(e.target.value)} placeholder="Report name" /><Button type="button" variant="secondary" onClick={save}>Save</Button></div>
    </form>
      {saved.length > 0 && <div className="mt-4 border-t pt-3"><h3 className="mb-1 text-sm font-medium">Saved reports</h3><ul className="space-y-1 text-sm">{saved.map((s) => <li key={s.report_id} className="flex items-center justify-between gap-2">
        <button className="truncate text-start text-brand-700 underline" onClick={() => { setDs(s.params.dataset); setGroup(s.params.group_by); setMetrics(s.params.metrics); setAnon(s.params.anonymize !== false) }}>{s.name}</button>
        <button className="text-xs text-slate-500" aria-label={`Delete ${s.name}`} onClick={async () => { await api.delete(`/reports/saved/${s.report_id}`).catch((e) => onError(errorMessage(e))); loadSaved() }}>Delete</button></li>)}</ul></div>}
    </Card>
    <Card title={out ? `${def?.label ?? ''}: ${out.rows.length} row(s)` : 'Result'} actions={out?.suppressed_cells > 0 && <Badge tone="amber">{out.suppressed_cells} small value(s) hidden</Badge>}>
      {!out ? <p className="text-sm text-slate-500">Choose what to group by and press Run.</p> :
        <Table rowKey={(r: any) => JSON.stringify(r)} rows={out.rows} empty="No matching data for this period." columns={out.columns.map((c: any) => ({ key: c.key, header: c.label, render: (r: any) => r[c.key] ?? '—' }))} />}
    </Card>
  </div>
}

function Extract({ from, to, onError }: { from: string; to: string; onError: (e: string | null) => void }) {
  const [r, setR] = useState<any>(null)
  const load = async () => { onError(null); try { setR((await api.get('/reports/deidentified', { params: { from, to } })).data) } catch (e) { onError(errorMessage(e)) } }
  return <Card title="De-identified visit data for research and analytics" actions={<div className="flex gap-2"><Button variant="secondary" onClick={load}>Preview</Button><Button onClick={() => openBlob(`/reports/deidentified?from=${from}&to=${to}&format=csv`, `deidentified-visits-${from}-to-${to}.csv`).catch((e) => onError(errorMessage(e)))}>Download CSV</Button></div>}>
    <p className="mb-3 text-sm text-slate-600">One row per visit. Uses the HIPAA Safe Harbor method: no names, contact details, record numbers or full dates; ages in 5-year bands (90+ grouped); ZIP codes cut to 3 digits. Subject codes change with every download, and patients who opted out of research are left out.</p>
    {r && <><p className="mb-2 text-sm">{r.rows} visit(s){r.excluded_opted_out ? `, ${r.excluded_opted_out} left out (opted out)` : ''}. Showing the first {r.preview.length}.</p>
      <Table rowKey={(x: any) => x.subject + x.visit_type + x.diagnoses + Math.random()} rows={r.preview} empty="No visits in this period." columns={['subject', 'age_group', 'gender', 'zip3', 'state', 'visit_year', 'visit_type', 'length_of_stay_days', 'diagnoses', 'lab_results', 'abnormal_results', 'medications'].map((k) => ({ key: k, header: k.replace(/_/g, ' '), render: (x: any) => x[k] ?? '—' }))} /></>}
  </Card>
}
