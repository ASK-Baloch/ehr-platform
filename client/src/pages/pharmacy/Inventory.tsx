import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../lib/api'
import { useCan } from '../../store'
import { DollarSign, Package, TrendingUp } from 'lucide-react'
import { Alert, Badge, Button, Card, Input, Kpi, Modal, PageHeader, Select, Table, fmtDate } from '../../components/ui'
import BarcodeInput from '../../components/BarcodeInput'

/** UC-15 inventory: stock, reorder levels, batches and expiry (F-061, F-062), barcode lookup (F-063). */
const EMPTY_MED = { generic_name: '', brand_name: '', strength: '', dosage_form: 'tablet', barcode: '', rxnorm_code: '', drug_class: '', default_dosage: '', default_frequency: '', unit_cost: '', unit_price: '', reorder_level: '50', is_controlled: false, is_taxable: false, status: 'active' }
const blank = (o: any) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]))

export default function Inventory() {
  const can = useCan(); const manage = can('pharmacy.inventory')
  const [filter, setFilter] = useState('all'); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[]>([])
  const [detail, setDetail] = useState<any | null>(null); const [med, setMed] = useState<any | null>(null)
  const [batch, setBatch] = useState<any | null>(null); const [adjust, setAdjust] = useState<any | null>(null)
  const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)
  const load = useCallback(() => api.get('/pharmacy/inventory', { params: { filter, q: q || undefined } }).then((r) => setRows(r.data)), [filter, q])
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [load])
  const refreshDetail = async (id: number) => { const r = await api.get('/pharmacy/inventory'); const m = r.data.find((y: any) => y.medicine_id === id); if (m) setDetail(m) }

  async function scan(code: string) {
    setError(null)
    try { const r = await api.get(`/pharmacy/scan/${encodeURIComponent(code)}`); setDetail(r.data.kind === 'medicine' ? r.data.medicine : rows.find((m) => m.medicine_id === r.data.batch.PharmacyInventory.medicine_id) ?? null); if (r.data.kind === 'batch') setNotice(`Batch ${code}: ${r.data.batch.PharmacyInventory.Medicine.generic_name}, ${r.data.batch.quantity} units, expires ${fmtDate(r.data.batch.expiry_date)}`) }
    catch (e) { setError(errorMessage(e)); if (manage) setMed({ ...EMPTY_MED, barcode: code }) }
  }
  async function saveMed(e: FormEvent) {
    e.preventDefault(); setError(null)
    const body = blank({ ...med, reorder_level: med.reorder_level }); delete body.medicine_id; delete body.stock; delete body.PharmacyInventory
    try { if (med.medicine_id) await api.put(`/pharmacy/medicines/${med.medicine_id}`, body); else await api.post('/pharmacy/medicines', body); setMed(null); setNotice('Medicine saved.'); load() } catch (err) { setError(errorMessage(err)) }
  }
  async function saveBatch(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { await api.post(`/pharmacy/medicines/${batch.medicine_id}/batches`, blank({ batch_code: batch.batch_code, quantity: batch.quantity, expiry_date: batch.expiry_date, unit_cost: batch.unit_cost, supplier: batch.supplier }))
      setBatch(null); setNotice('Stock received.'); await load(); refreshDetail(batch.medicine_id) } catch (err) { setError(errorMessage(err)) }
  }
  async function saveAdjust(e: FormEvent) {
    e.preventDefault(); setError(null)
    try { await api.post(`/pharmacy/batches/${adjust.batch_id}/adjust`, { delta: Number(adjust.delta), reason: adjust.reason, notes: adjust.notes || null }); setAdjust(null); setNotice('Stock adjusted.'); await load(); refreshDetail(adjust.medicine_id) } catch (err) { setError(errorMessage(err)) }
  }
  const stockBadges = (s: any) => <div className="flex flex-wrap gap-1">{s.low_stock && <Badge tone="amber">low stock</Badge>}{s.expiring_quantity > 0 && <Badge tone="amber">{s.expiring_quantity} expiring</Badge>}{s.expired > 0 && <Badge tone="red">{s.expired} expired</Badge>}</div>
  const modalOpen = !!(med || batch || adjust)

  return <div className="space-y-4">
    <PageHeader title="Medicine inventory" actions={manage && <Button onClick={() => { setError(null); setMed({ ...EMPTY_MED }) }}>Add medicine</Button>} />
    <Alert tone="green">{notice}</Alert><Alert>{!modalOpen ? error : null}</Alert>
    <Card><div className="grid gap-3 md:grid-cols-[1fr_1fr_12rem] md:items-end">
      <div><span className="mb-1 block text-sm font-medium text-slate-700">Barcode lookup</span><BarcodeInput onScan={scan} /></div>
      <Input label="Search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, brand or RxNorm" />
      <Select label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">All medicines</option><option value="low">Low stock</option><option value="expiring">Expiring soon</option><option value="expired">Expired stock</option></Select>
    </div></Card>
    <Table rows={rows} rowKey={(m: any) => m.medicine_id} empty="No medicines" onRowClick={(m: any) => setDetail(m)} columns={[
      { key: 'n', header: 'Medicine', render: (m: any) => <><b>{m.generic_name}</b> {m.strength} {m.dosage_form}{m.brand_name && <span className="text-slate-500"> · {m.brand_name}</span>}{m.status !== 'active' && <> <Badge>inactive</Badge></>}</> },
      { key: 'b', header: 'Barcode', render: (m: any) => <span className="font-mono text-xs">{m.barcode ?? '—'}</span> },
      { key: 'u', header: 'Usable', render: (m: any) => <span className={m.stock.low_stock ? 'font-semibold text-amber-700' : ''}>{m.stock.usable}</span> },
      { key: 'r', header: 'Reorder at', render: (m: any) => m.stock.reorder_level },
      { key: 'e', header: 'Next expiry', render: (m: any) => fmtDate(m.stock.next_expiry) },
      { key: 'f', header: 'Alerts', render: (m: any) => stockBadges(m.stock) }]} />

    <Modal open={!!detail && !modalOpen} title={detail ? `${detail.generic_name} ${detail.strength ?? ''}` : ''} onClose={() => setDetail(null)} wide>
      {detail && <div className="space-y-3 text-sm">
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2"><div>Barcode: <span className="font-mono">{detail.barcode ?? '—'}</span></div><div>RxNorm: {detail.rxnorm_code ?? '—'}</div>
          <div>Class: {detail.drug_class?.replace(/_/g, ' ') ?? '—'}</div><div>Default sig: {[detail.default_dosage, detail.default_frequency].filter(Boolean).join(', ') || '—'}</div>
          <div>Unit cost: {detail.unit_cost != null ? `$${detail.unit_cost}` : '—'}</div><div>Unit price: {detail.unit_price != null ? `$${detail.unit_price}` : '—'}</div></div>
        {stockBadges(detail.stock)}
        <Table rows={(detail.PharmacyInventory?.batches ?? []).slice().sort((a: any, b: any) => a.expiry_date.localeCompare(b.expiry_date))} rowKey={(b: any) => b.batch_id} empty="No batches" columns={[
          { key: 'c', header: 'Batch', render: (b: any) => <span className="font-mono">{b.batch_code}</span> }, { key: 'q', header: 'Qty', render: (b: any) => b.quantity },
          { key: 'e', header: 'Expires', render: (b: any) => <span className={b.expiry_date < new Date().toISOString().slice(0, 10) ? 'font-semibold text-red-700' : ''}>{fmtDate(b.expiry_date)}</span> },
          { key: 's', header: 'Supplier', render: (b: any) => b.supplier ?? '' }, { key: 'uc', header: 'Cost', render: (b: any) => b.unit_cost != null ? `$${b.unit_cost}` : '' },
          { key: 'x', header: '', render: (b: any) => manage && <Button size="sm" variant="ghost" onClick={() => { setError(null); setAdjust({ batch_id: b.batch_id, medicine_id: detail.medicine_id, code: b.batch_code, delta: '', reason: 'count_correction', notes: '' }) }}>Adjust</Button> }]} />
        {manage && <div className="flex gap-2"><Button size="sm" onClick={() => { setError(null); setBatch({ medicine_id: detail.medicine_id, batch_code: '', quantity: '', expiry_date: '', unit_cost: detail.unit_cost ?? '', supplier: '' }) }}>Receive stock</Button>
          <Button size="sm" variant="secondary" onClick={() => { setError(null); setMed({ ...EMPTY_MED, ...Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, v ?? ''])), reorder_level: String(detail.stock.reorder_level) }) }}>Edit medicine</Button></div>}
      </div>}
    </Modal>
    <Modal open={!!med} title={med?.medicine_id ? 'Edit medicine' : 'Add medicine'} onClose={() => setMed(null)} wide>
      {med && <form onSubmit={saveMed} className="grid gap-3 sm:grid-cols-3"><div className="sm:col-span-3"><Alert>{error}</Alert></div>
        <Input label="Generic name *" value={med.generic_name} onChange={(e) => setMed({ ...med, generic_name: e.target.value })} required />
        <Input label="Brand name" value={med.brand_name} onChange={(e) => setMed({ ...med, brand_name: e.target.value })} />
        <Input label="Strength" value={med.strength} onChange={(e) => setMed({ ...med, strength: e.target.value })} placeholder="500 mg" />
        <Input label="Dosage form" value={med.dosage_form} onChange={(e) => setMed({ ...med, dosage_form: e.target.value })} />
        <Input label="Barcode (NDC/UPC)" value={med.barcode} onChange={(e) => setMed({ ...med, barcode: e.target.value })} />
        <Input label="RxNorm code" value={med.rxnorm_code} onChange={(e) => setMed({ ...med, rxnorm_code: e.target.value })} />
        <Input label="Drug class" value={med.drug_class} onChange={(e) => setMed({ ...med, drug_class: e.target.value })} hint="Used for allergy and interaction checks" />
        <Input label="Default dose" value={med.default_dosage} onChange={(e) => setMed({ ...med, default_dosage: e.target.value })} />
        <Input label="Default frequency" value={med.default_frequency} onChange={(e) => setMed({ ...med, default_frequency: e.target.value })} />
        <Input label="Unit cost ($)" type="number" step="0.01" value={med.unit_cost} onChange={(e) => setMed({ ...med, unit_cost: e.target.value })} />
        <Input label="Unit price ($)" type="number" step="0.01" value={med.unit_price} onChange={(e) => setMed({ ...med, unit_price: e.target.value })} />
        <Input label="Reorder level" type="number" value={med.reorder_level} onChange={(e) => setMed({ ...med, reorder_level: e.target.value })} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!med.is_controlled} onChange={(e) => setMed({ ...med, is_controlled: e.target.checked })} /> Controlled substance</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!med.is_taxable} onChange={(e) => setMed({ ...med, is_taxable: e.target.checked })} /> Taxable</label>
        <Select label="Status" value={med.status} onChange={(e) => setMed({ ...med, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></Select>
        <div className="sm:col-span-3"><Button type="submit">Save</Button></div></form>}
    </Modal>
    <Modal open={!!batch} title="Receive stock" onClose={() => setBatch(null)}>
      {batch && <form onSubmit={saveBatch} className="space-y-3"><Alert>{error}</Alert>
        <Input label="Batch / lot code *" value={batch.batch_code} onChange={(e) => setBatch({ ...batch, batch_code: e.target.value })} required />
        <div className="grid grid-cols-2 gap-3"><Input label="Quantity *" type="number" min={1} value={batch.quantity} onChange={(e) => setBatch({ ...batch, quantity: e.target.value })} required />
          <Input label="Expiry date *" type="date" value={batch.expiry_date} onChange={(e) => setBatch({ ...batch, expiry_date: e.target.value })} required />
          <Input label="Unit cost ($)" type="number" step="0.01" value={batch.unit_cost} onChange={(e) => setBatch({ ...batch, unit_cost: e.target.value })} />
          <Input label="Supplier" value={batch.supplier} onChange={(e) => setBatch({ ...batch, supplier: e.target.value })} /></div>
        <Button type="submit">Receive</Button></form>}
    </Modal>
    <Modal open={!!adjust} title={`Adjust batch ${adjust?.code ?? ''}`} onClose={() => setAdjust(null)}>
      {adjust && <form onSubmit={saveAdjust} className="space-y-3"><Alert>{error}</Alert>
        <Input label="Change in units (negative to remove)" type="number" value={adjust.delta} onChange={(e) => setAdjust({ ...adjust, delta: e.target.value })} required />
        <Select label="Reason" value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })}>
          {[['count_correction', 'Count correction'], ['damaged', 'Damaged'], ['expired_writeoff', 'Expired write-off'], ['returned_to_supplier', 'Returned to supplier'], ['other', 'Other']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
        <Input label="Notes" value={adjust.notes} onChange={(e) => setAdjust({ ...adjust, notes: e.target.value })} />
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}

/** F-074 profit margins per medicine. */
export function Margins() {
  const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
  const [from, setFrom] = useState(d(-30)); const [to, setTo] = useState(d(0)); const [data, setData] = useState<any>(null)
  useEffect(() => { api.get('/pharmacy/reports/margins', { params: { from, to } }).then((r) => setData(r.data)) }, [from, to])
  const money = (v: any) => (v == null ? '—' : `$${Number(v).toFixed(2)}`)
  const rows = data?.rows ?? []
  const tot = rows.reduce((s: any, r: any) => ({ revenue: s.revenue + (r.revenue ?? 0), cogs: s.cogs + (r.cost_of_goods ?? 0) }), { revenue: 0, cogs: 0 })
  async function csv() {
    const r = await api.get('/pharmacy/reports/margins', { params: { from, to, format: 'csv' }, responseType: 'blob' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(r.data); a.download = `medicine-margins-${from}-to-${to}.csv`; a.click()
  }
  return <div className="space-y-4">
    <PageHeader title="Medicine profit margins" actions={<Button variant="secondary" onClick={csv}>Export CSV</Button>} />
    <div className="flex flex-wrap items-end gap-3"><Input label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><Input label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
    <div className="grid gap-4 sm:grid-cols-3">
      <Kpi compact label="Revenue (dispensed)" icon={TrendingUp} tone="ok" value={<span className="text-ok">{money(tot.revenue)}</span>} />
      <Kpi compact label="Cost of goods" icon={Package} value={money(tot.cogs)} />
      <Kpi compact label="Gross profit" icon={DollarSign} tone={tot.revenue - tot.cogs < 0 ? 'alert' : 'ok'} value={<span className={tot.revenue - tot.cogs < 0 ? 'text-crit' : 'text-ok'}>{money(tot.revenue - tot.cogs)}</span>} />
    </div>
    <Table rows={rows} rowKey={(r: any) => r.medicine_id} columns={[
      { key: 'n', header: 'Medicine', render: (r: any) => r.name }, { key: 'p', header: 'Price', render: (r: any) => money(r.unit_price) }, { key: 'c', header: 'Avg cost', render: (r: any) => money(r.avg_unit_cost) },
      { key: 'm', header: 'Margin', render: (r: any) => r.margin_percent == null ? '—' : <span className={r.margin_percent < 0 ? 'text-red-700' : ''}>{r.margin_percent}%</span> },
      { key: 'u', header: 'Units dispensed', render: (r: any) => r.units_dispensed }, { key: 'rv', header: 'Revenue', render: (r: any) => money(r.revenue) },
      { key: 'g', header: 'Gross profit', render: (r: any) => money(r.gross_profit) }]} />
  </div>
}
