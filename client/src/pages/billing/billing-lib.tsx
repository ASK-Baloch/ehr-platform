import { useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { Badge, Input, Select } from '../../components/ui'

/** Currency and tax wording from Settings: US (USD, sales tax) or Pakistan (PKR, GST). Loaded once after sign-in. */
export const billingConfig = { currency: 'USD', tax_label: 'Sales tax' }
export async function loadBillingConfig() {
  try { const r = await api.get('/billing/config'); billingConfig.currency = r.data.currency || 'USD'; billingConfig.tax_label = r.data.tax_label || 'Sales tax' } catch { /* not a billing user */ }
}
export const taxLabel = () => billingConfig.tax_label
export const usd = (x: any) => (x == null ? '—' : Number(x).toLocaleString(billingConfig.currency === 'PKR' ? 'en-PK' : 'en-US', { style: 'currency', currency: billingConfig.currency }))
export const STATUS_TONE: Record<string, 'slate' | 'blue' | 'amber' | 'green' | 'red'> = { draft: 'slate', issued: 'blue', partially_paid: 'amber', paid: 'green', void: 'slate' }
export function InvoiceStatus({ inv }: { inv: any }) {
  return <span className="flex flex-wrap gap-1"><Badge tone={STATUS_TONE[inv.status]}>{inv.status.replace('_', ' ')}</Badge>{inv.overdue && <Badge tone="red">overdue</Badge>}</span>
}
export const CLAIM_TONE: Record<string, 'slate' | 'blue' | 'amber' | 'green' | 'red'> = { draft: 'slate', submitted: 'blue', approved: 'green', partially_approved: 'amber', denied: 'red', paid: 'green' }

/** Same math as the server (F-066), for live totals while editing. */
export function calcLines(lines: any[], invoiceDiscount = 0) {
  const c = (x: number) => Math.round(x * 100) / 100
  let subtotal = 0, discount = 0, tax = 0
  for (const l of lines) {
    const gross = c(Number(l.quantity || 0) * Number(l.unit_price || 0)); const dp = Math.min(100, Number(l.discount_percent || 0) + invoiceDiscount)
    const d = c((gross * dp) / 100); const t = c(((gross - d) * Number(l.tax_percent || 0)) / 100)
    subtotal += gross; discount += d; tax += t
  }
  return { subtotal: c(subtotal), discount: c(discount), tax: c(tax), total: c(subtotal - discount + tax) }
}

/**
 * Card entry. Card numbers never go to our server: with Stripe configured the browser would tokenize through Stripe Elements;
 * in the built-in simulator mode (no Stripe keys) staff pick a test card that approves or declines.
 */
export function CardTokenField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [mode, setMode] = useState<string>('simulator')
  useEffect(() => { api.get('/billing/config').then((r) => setMode(r.data.card_processor)).catch(() => {}) }, [])
  if (mode === 'stripe') return <Input label="Stripe payment method ID" value={value} onChange={(e) => onChange(e.target.value)} placeholder="pm_…" hint="From the card terminal / Stripe Elements" />
  return <Select label="Card (test mode: no card processor configured)" value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Choose…</option><option value="pm_card_visa">Test Visa •••• 4242 (approves)</option><option value="tok_fail_declined">Test card (declines)</option></Select>
}
