import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, errorMessage } from '../../lib/api'
import { openBlob } from '../../lib/download'
import { useCan } from '../../store'
import { Alert, Badge, Button, Card, Input, Modal, PageHeader, Select, Table, fmtDate, fmtDateTime } from '../../components/ui'
import { CLAIM_TONE, CardTokenField, InvoiceStatus, usd, taxLabel } from './billing-lib'

/** UC-18: settle an invoice — payments (F-067), receipts (F-068), insurance claims (F-070), refunds (F-073), reminders (F-072). */
export default function InvoiceDetail() {
  const { id } = useParams(); const can = useCan(); const billing = can('billing.manage')
  const [inv, setInv] = useState<any>(null); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<string | null>(null)
  const [pay, setPay] = useState<any | null>(null); const [refund, setRefund] = useState<any | null>(null)
  const [claim, setClaim] = useState<any | null>(null); const [decision, setDecision] = useState<any | null>(null); const [claims, setClaims] = useState<Record<number, any>>({})
  const [insurances, setInsurances] = useState<any[]>([])
  const load = useCallback(async () => {
    const r = await api.get(`/billing/invoices/${id}`); setInv(r.data)
    if (billing) {
      const full = await Promise.all(r.data.InsuranceClaims.map((c: any) => api.get(`/billing/claims/${c.claim_id}`).then((x) => x.data)))
      setClaims(Object.fromEntries(full.map((c) => [c.claim_id, c])))
    }
  }, [id, billing])
  useEffect(() => { load().catch((e) => setError(errorMessage(e))) }, [load])
  if (!inv) return error ? <Alert>{error}</Alert> : <p className="text-slate-500">Loading…</p>
  const open = ['issued', 'partially_paid'].includes(inv.status)
  const modal = !!(pay || refund || claim || decision)
  const run = async (fn: () => Promise<unknown>, ok: string) => { setError(null); try { await fn(); setNotice(ok); await load(); return true } catch (e) { setError(errorMessage(e)); return false } }

  async function openClaim() {
    setError(null)
    const p = await api.get(`/patients/${inv.patient_id}`); setInsurances(p.data.PatientInsurances)
    setClaim({ patient_insurance_id: p.data.PatientInsurances.find((x: any) => x.is_primary)?.patient_insurance_id ?? p.data.PatientInsurances[0]?.patient_insurance_id ?? '', claim_amount: String(inv.balance), codes: '' })
  }

  return <div className="space-y-4">
    <PageHeader title={inv.invoice_number} subtitle={`${inv.Patient.full_name} · MRN ${inv.Patient.mrn}`} actions={<>
      {billing && <Link to={`/patients/${inv.patient_id}?tab=billing`}><Button variant="ghost">Billing history</Button></Link>}
      <Button variant="secondary" onClick={() => openBlob(`/billing/invoices/${inv.invoice_id}/pdf`)}>Print invoice</Button>
      {billing && inv.status === 'draft' && <Button onClick={() => run(() => api.post(`/billing/invoices/${inv.invoice_id}/issue`), 'Invoice issued.')}>Issue invoice</Button>}
      {billing && open && <Button variant="secondary" onClick={() => run(() => api.post(`/billing/invoices/${inv.invoice_id}/remind`), 'Payment reminder sent to the patient.')}>Send reminder</Button>}
      {billing && open && <Button onClick={() => { setError(null); setPay({ amount: String(inv.balance), method: 'card', reference: '', card_token: '' }) }}>Take payment</Button>}
    </>} />
    <Alert tone="green">{notice}</Alert><Alert>{!modal ? error : null}</Alert>
    <div className="grid gap-4 sm:grid-cols-4">
      <Card><div className="text-sm text-slate-500">Total</div><div className="text-2xl font-semibold">{usd(inv.total)}</div></Card>
      <Card><div className="text-sm text-slate-500">Paid (net of refunds)</div><div className="text-2xl font-semibold">{usd(inv.net_paid)}</div></Card>
      <Card><div className="text-sm text-slate-500">Balance</div><div className={`text-2xl font-semibold ${inv.balance > 0 ? 'text-amber-700' : ''}`}>{usd(inv.balance)}</div></Card>
      <Card><div className="text-sm text-slate-500">Status</div><div className="mt-1"><InvoiceStatus inv={inv} /></div><div className="text-xs text-slate-500">Issued {fmtDate(inv.issued_at)} · due {fmtDate(inv.due_date)}</div></Card>
    </div>
    <Card title="Items">
      <Table rows={inv.items} rowKey={(i: any) => i.invoice_item_id} columns={[
        { key: 'd', header: 'Description', render: (i: any) => <>{i.description}<div className="text-xs text-slate-500">{i.item_type}{i.cpt_code ? ` · CPT ${i.cpt_code}` : ''}</div></> },
        { key: 'q', header: 'Qty', render: (i: any) => i.quantity }, { key: 'p', header: 'Price', render: (i: any) => usd(i.unit_price) },
        { key: 'ds', header: 'Discount', render: (i: any) => Number(i.discount_amount) ? `-${usd(i.discount_amount)} (${Number(i.discount_percent)}%)` : '' },
        { key: 't', header: 'Tax', render: (i: any) => Number(i.tax_amount) ? `${usd(i.tax_amount)} (${Number(i.tax_percent)}%)` : '' }, { key: 'a', header: 'Amount', render: (i: any) => usd(i.line_total) }]} />
      <dl className="ms-auto mt-3 grid max-w-xs grid-cols-2 gap-1 text-sm"><dt>Subtotal</dt><dd className="text-end">{usd(inv.subtotal)}</dd><dt>Discounts</dt><dd className="text-end">-{usd(inv.discount_total)}</dd>
        <dt>{taxLabel()}</dt><dd className="text-end">{usd(inv.tax_total)}</dd><dt className="font-semibold">Total</dt><dd className="text-end font-semibold">{usd(inv.total)}</dd></dl>
      {inv.notes && <p className="mt-2 text-sm text-slate-600">Notes: {inv.notes}</p>}
      {inv.status === 'void' && <p className="mt-2 text-sm text-red-700">Void: {inv.void_reason}</p>}
    </Card>
    <Card title="Payments and refunds">
      <Table rows={inv.Payments} rowKey={(p: any) => p.payment_id} empty="No payments yet" columns={[
        { key: 'w', header: 'Date', render: (p: any) => fmtDateTime(p.paid_at) }, { key: 'r', header: 'Receipt #', render: (p: any) => <span className="font-mono text-xs">{p.receipt_number}</span> },
        { key: 'm', header: 'Method', render: (p: any) => <>{p.payment_method}{p.reference ? <span className="text-slate-500"> · {p.reference}</span> : ''}</> },
        { key: 'a', header: 'Amount', render: (p: any) => usd(p.amount) },
        { key: 'rf', header: 'Refunds', render: (p: any) => (p.Refunds ?? []).map((r: any) => <div key={r.refund_id} className="text-red-700">-{usd(r.amount)} · {r.reason}</div>) },
        { key: 'x', header: '', render: (p: any) => <div className="flex justify-end gap-1"><Button size="sm" variant="ghost" onClick={() => openBlob(`/billing/payments/${p.payment_id}/receipt.pdf`)}>Receipt</Button><Button size="sm" variant="ghost" title="80 mm receipt for thermal printers" onClick={() => openBlob(`/billing/payments/${p.payment_id}/receipt.pdf?format=thermal`)}>Thermal</Button>
          {billing && <Button size="sm" variant="ghost" onClick={() => { setError(null); setRefund({ payment: p, amount: '', reason: '' }) }}>Refund</Button>}</div> }]} />
    </Card>
    {billing && <Card title="Insurance claims" actions={open && <Button size="sm" variant="secondary" onClick={openClaim}>New claim</Button>}>
      {Object.values(claims).length === 0 && <p className="text-sm text-slate-500">No claims for this invoice.</p>}
      <div className="space-y-3">{Object.values(claims).map((c: any) => <div key={c.claim_id} className="rounded-md border p-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><b className="font-mono">{c.claim_number ?? `Draft claim ${c.claim_id}`}</b><Badge tone={CLAIM_TONE[c.status]}>{c.status.replace('_', ' ')}</Badge>
          <span className="text-slate-600">{c.PatientInsurance?.provider_name} · member {c.PatientInsurance?.policy_number} · claimed {usd(c.claim_amount)}{c.approved_amount != null ? ` · approved ${usd(c.approved_amount)}` : ''}</span>
          <span className="ms-auto flex gap-1">
            <Button size="sm" variant="ghost" onClick={() => openBlob(`/billing/claims/${c.claim_id}/pdf`)}>Claim form</Button>
            {['draft', 'denied'].includes(c.status) && <Button size="sm" onClick={() => run(() => api.post(`/billing/claims/${c.claim_id}/submit`), 'Claim submitted.')}>Submit</Button>}
            {c.status === 'submitted' && <Button size="sm" onClick={() => { setError(null); setDecision({ claim: c, status: 'approved', approved_amount: String(c.claim_amount), denial_reason: '' }) }}>Record payer decision</Button>}
            {['approved', 'partially_approved'].includes(c.status) && <Button size="sm" onClick={() => run(() => api.post(`/billing/claims/${c.claim_id}/payment`, {}), 'Insurance payment posted.')}>Post insurance payment</Button>}
          </span></div>
        <div className="mt-1 text-slate-600">Diagnoses: {(c.diagnosis_codes ?? []).join(', ') || '—'}</div>
        {c.denial_reason && <div className="text-red-700">Denied: {c.denial_reason}</div>}
        {c.problems?.length > 0 && <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2"><b>Needs correction before submitting:</b><ul className="list-disc ps-5">{c.problems.map((p: string) => <li key={p}>{p}</li>)}</ul>
          <Button size="sm" variant="ghost" onClick={() => { const codes = window.prompt('ICD-10-CM codes, comma separated', (c.diagnosis_codes ?? []).join(', ')); if (codes != null) run(() => api.put(`/billing/claims/${c.claim_id}`, { diagnosis_codes: codes.split(',').map((x) => x.trim()).filter(Boolean) }), 'Claim updated.') }}>Edit diagnosis codes</Button></div>}
      </div>)}</div>
    </Card>}
    {billing && inv.status !== 'void' && inv.net_paid <= 0 && <div><Button variant="danger" size="sm" onClick={() => { const reason = window.prompt('Reason for voiding this invoice?'); if (reason) run(() => api.post(`/billing/invoices/${inv.invoice_id}/void`, { reason }), 'Invoice voided.') }}>Void invoice</Button></div>}

    <Modal open={!!pay} title="Take payment" onClose={() => setPay(null)}>
      {pay && <form className="space-y-3" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (await run(() => api.post(`/billing/invoices/${inv.invoice_id}/payments`, { amount: Number(pay.amount), method: pay.method, reference: pay.reference || null, card_token: pay.card_token || null }), 'Payment received. The receipt is ready.')) setPay(null) }}>
        <Alert>{error}</Alert>
        <div className="grid grid-cols-2 gap-3"><Input label={`Amount (balance ${usd(inv.balance)})`} type="number" step="0.01" min={0.01} value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} required />
          <Select label="Method" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="card">Credit/debit card</option><option value="hsa">HSA/FSA card</option><option value="cash">Cash</option><option value="check">Check</option><option value="insurance">Insurance (manual)</option></Select></div>
        {['card', 'hsa'].includes(pay.method) && <CardTokenField value={pay.card_token} onChange={(v) => setPay({ ...pay, card_token: v })} />}
        {['check', 'insurance', 'cash'].includes(pay.method) && <Input label={pay.method === 'check' ? 'Check number *' : 'Reference'} value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />}
        <Button type="submit">Charge {usd(Number(pay.amount || 0))}</Button></form>}
    </Modal>
    <Modal open={!!refund} title={`Refund ${refund?.payment.receipt_number ?? ''}`} onClose={() => setRefund(null)}>
      {refund && <form className="space-y-3" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (await run(() => api.post(`/billing/payments/${refund.payment.payment_id}/refunds`, { amount: Number(refund.amount), reason: refund.reason }), 'Refund issued.')) setRefund(null) }}>
        <Alert>{error}</Alert>
        <p className="text-sm text-slate-600">Paid {usd(refund.payment.amount)} by {refund.payment.payment_method}; already refunded {usd((refund.payment.Refunds ?? []).reduce((s: number, r: any) => s + Number(r.amount), 0))}.</p>
        <Input label="Refund amount" type="number" step="0.01" min={0.01} value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} required />
        <Input label="Reason *" value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} required />
        <Button type="submit" variant="danger">Issue refund</Button></form>}
    </Modal>
    <Modal open={!!claim} title="New insurance claim" onClose={() => setClaim(null)}>
      {claim && <form className="space-y-3" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (await run(() => api.post(`/billing/invoices/${inv.invoice_id}/claims`, { patient_insurance_id: claim.patient_insurance_id, claim_amount: Number(claim.claim_amount), diagnosis_codes: claim.codes.split(',').map((x: string) => x.trim()).filter(Boolean) }), 'Claim created. Review any problems, then submit.')) setClaim(null) }}>
        <Alert>{error}</Alert>
        {insurances.length === 0 ? <Alert tone="amber">This patient has no insurance on file. Add it on the patient chart first.</Alert> :
          <Select label="Policy" value={claim.patient_insurance_id} onChange={(e) => setClaim({ ...claim, patient_insurance_id: e.target.value })}>{insurances.map((i) => <option key={i.patient_insurance_id} value={i.patient_insurance_id}>{i.provider_name} · {i.policy_number}{i.is_primary ? ' (primary)' : ''}</option>)}</Select>}
        <Input label="Claim amount" type="number" step="0.01" value={claim.claim_amount} onChange={(e) => setClaim({ ...claim, claim_amount: e.target.value })} />
        <Input label="ICD-10-CM codes (comma separated)" value={claim.codes} onChange={(e) => setClaim({ ...claim, codes: e.target.value })} hint="Leave blank to use the patient's active problem list" />
        <Button type="submit" disabled={!insurances.length}>Create claim</Button></form>}
    </Modal>
    <Modal open={!!decision} title="Payer decision" onClose={() => setDecision(null)}>
      {decision && <form className="space-y-3" onSubmit={async (e: FormEvent) => { e.preventDefault(); if (await run(() => api.post(`/billing/claims/${decision.claim.claim_id}/decision`, { status: decision.status, approved_amount: decision.status === 'denied' ? null : Number(decision.approved_amount), denial_reason: decision.denial_reason || null }), 'Decision recorded.')) setDecision(null) }}>
        <Alert>{error}</Alert>
        <Select label="Decision" value={decision.status} onChange={(e) => setDecision({ ...decision, status: e.target.value })}><option value="approved">Approved</option><option value="partially_approved">Partially approved</option><option value="denied">Denied</option></Select>
        {decision.status !== 'denied' ? <Input label="Approved amount" type="number" step="0.01" value={decision.approved_amount} onChange={(e) => setDecision({ ...decision, approved_amount: e.target.value })} />
          : <Input label="Denial reason (from the payer)" value={decision.denial_reason} onChange={(e) => setDecision({ ...decision, denial_reason: e.target.value })} required />}
        <Button type="submit">Save</Button></form>}
    </Modal>
  </div>
}
