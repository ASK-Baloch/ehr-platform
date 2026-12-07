/**
 * Card payment gateway (spec adaptation: Stripe for US). With STRIPE_SECRET_KEY set, charges and refunds go to Stripe;
 * otherwise a built-in simulator approves any token except ones starting with "tok_fail" (used for UC-18 alt 1 testing).
 * Card numbers never reach this server: the browser tokenizes them (Stripe Elements) and sends a payment method id.
 */
export interface ChargeResult { ok: boolean; processor: 'stripe' | 'simulator'; ref?: string; error?: string }

const stripe = async (path: string, body: Record<string, string>) => {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
  });
  const j: any = await r.json().catch(() => ({}));
  return { ok: r.ok, json: j };
};

export async function chargeCard(amountCents: number, token: string, description: string): Promise<ChargeResult> {
  if (process.env.STRIPE_SECRET_KEY) {
    const { ok, json } = await stripe('payment_intents', { amount: String(amountCents), currency: 'usd', payment_method: token, confirm: 'true', description,
      'automatic_payment_methods[enabled]': 'true', 'automatic_payment_methods[allow_redirects]': 'never' });
    if (!ok || json.status !== 'succeeded') return { ok: false, processor: 'stripe', error: json.error?.message ?? `Payment ${json.status ?? 'failed'}` };
    return { ok: true, processor: 'stripe', ref: json.id };
  }
  if (!token || token.startsWith('tok_fail')) return { ok: false, processor: 'simulator', error: 'Card declined' };
  return { ok: true, processor: 'simulator', ref: `sim_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` };
}

export async function refundCard(processor: string | null, ref: string | null, amountCents: number): Promise<ChargeResult> {
  if (processor === 'stripe' && ref && process.env.STRIPE_SECRET_KEY) {
    const { ok, json } = await stripe('refunds', { payment_intent: ref, amount: String(amountCents) });
    return ok ? { ok: true, processor: 'stripe', ref: json.id } : { ok: false, processor: 'stripe', error: json.error?.message ?? 'Refund failed' };
  }
  return { ok: true, processor: 'simulator', ref: `simre_${Date.now().toString(36)}` };
}
