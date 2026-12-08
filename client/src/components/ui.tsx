import { Link } from 'react-router-dom'
import { useEffect, useId, useRef, type ComponentType, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { facilityTimeZone } from '../lib/facilityTime'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Button({ variant = 'primary', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'danger-soft' | 'ghost'; size?: 'sm' | 'md' }) {
  return <button {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:opacity-50 disabled:cursor-not-allowed',
    size === 'sm' ? 'px-2.5 py-1 text-sm' : 'px-4 py-2 text-sm',
    variant === 'primary' && 'bg-brand-600 text-on-brand shadow-card hover:bg-brand-700',
    variant === 'secondary' && 'border border-line bg-surface text-slate-700 hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700',
    variant === 'danger' && 'bg-crit-solid text-white hover:bg-crit-solid-hover',
    variant === 'danger-soft' && 'border border-crit-line bg-crit-bg text-crit hover:border-crit-edge hover:bg-red-100',
    variant === 'ghost' && 'text-ink-2 hover:bg-chrome', className)} />
}

export function Field({ label, error, hint, children, id }: { label: string; error?: string | null; hint?: string; children: (id: string) => ReactNode; id?: string }) {
  const gen = useId(); const fid = id ?? gen
  return <div className="space-y-1">
    <label htmlFor={fid} className="block text-sm font-medium text-slate-700">{label}</label>
    {children(fid)}
    {hint && !error && <p className="text-xs text-ink-muted">{hint}</p>}
    {error && <p className="text-xs text-crit" role="alert">{error}</p>}
  </div>
}

const inputCls = 'block w-full rounded-md border border-line bg-field px-3 py-2 text-sm text-ink placeholder:text-ink-muted shadow-card focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:bg-chrome disabled:text-ink-muted aria-[invalid=true]:border-crit-edge'
export function Input({ label, error, hint, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string | null; hint?: string }) {
  return <Field label={label} error={error} hint={hint}>{(id) => <input id={id} {...p} aria-invalid={!!error} className={cx(inputCls, className)} />}</Field>
}
export function Select({ label, error, children, className, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; error?: string | null }) {
  return <Field label={label} error={error}>{(id) => <select id={id} {...p} className={cx(inputCls, className)}>{children}</select>}</Field>
}
export function Textarea({ label, error, className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string | null }) {
  return <Field label={label} error={error}>{(id) => <textarea id={id} {...p} className={cx(inputCls, className)} />}</Field>
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={cx('rounded-xl border border-line bg-surface shadow-card', className)}>
    {(title || actions) && <header className="flex items-center justify-between border-b border-line px-4 py-3">
      <h2 className="text-sm font-semibold text-ink">{title}</h2><div className="flex gap-2">{actions}</div></header>}
    <div className="p-4">{children}</div>
  </section>
}

export function Badge({ tone = 'slate', children }: { tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue'; children: ReactNode }) {
  const tones = { slate: 'border-line bg-chrome text-ink-2', green: 'border-ok-line bg-ok-bg text-ok', red: 'border-crit-line bg-crit-bg text-crit', amber: 'border-warn-line bg-warn-bg text-warn', blue: 'border-brand-200 bg-brand-50 text-brand-700' }
  return <span className={cx('inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>
}

export function Alert({ tone = 'red', children }: { tone?: 'red' | 'green' | 'amber' | 'blue'; children: ReactNode }) {
  if (!children) return null
  const tones = { red: 'border-crit-line bg-crit-bg text-red-800', green: 'border-ok-line bg-ok-bg text-emerald-800', amber: 'border-warn-line bg-warn-bg text-amber-900', blue: 'border-brand-200 bg-brand-50 text-brand-800' }
  return <div role={tone === 'red' ? 'alert' : 'status'} className={cx('rounded-md border px-3 py-2 text-sm', tones[tone])}>{children}</div>
}

export function Modal({ open, title, onClose, children, wide }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('input,select,textarea,button')?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); prev?.focus() }
  }, [open, onClose])
  if (!open) return null
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cx('w-full rounded-xl border border-line bg-surface shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
      <header className="flex items-center justify-between rounded-t-xl border-b border-line bg-chrome px-5 py-3"><h2 className="font-semibold text-ink">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="rounded p-1 text-ink-muted hover:bg-slate-200 hover:text-ink">✕</button></header>
      <div className="p-5">{children}</div>
    </div>
  </div>
}

export interface Column<T> { key: string; header: string; render?: (row: T) => ReactNode; className?: string }
export function Table<T>({ columns, rows, rowKey, empty = 'No records', onRowClick }: { columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string | number; empty?: string; onRowClick?: (r: T) => void }) {
  return <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table">
    <table className="min-w-full text-sm tabular-nums">
      <thead className="border-b border-line bg-thead"><tr>{columns.map((c) => <th key={c.key} scope="col" className={cx('px-3 py-2.5 text-start text-xs font-semibold uppercase tracking-wide text-ink-muted', c.className)}>{c.header}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-200 bg-surface">
        {rows.length === 0 && <tr><td colSpan={columns.length} className="px-3 py-6 text-center text-ink-muted">{empty}</td></tr>}
        {rows.map((r) => <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('transition-colors hover:bg-brand-50', onRowClick && 'cursor-pointer')}>
          {columns.map((c) => <td key={c.key} className={cx('px-3 py-2 align-top text-ink', c.className)}>{c.render ? c.render(r) : String((r as any)[c.key] ?? '')}</td>)}
        </tr>)}
      </tbody>
    </table>
  </div>
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return <div className="flex items-center justify-between pt-3 text-sm text-ink-2 tabular-nums">
    <span>{total} total</span>
    <div className="flex items-center gap-2">
      <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <span>Page {page} of {pages}</span>
      <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  </div>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
    <div><h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>{subtitle && <p className="text-sm text-ink-2">{subtitle}</p>}</div>
    <div className="flex gap-2">{actions}</div>
  </div>
}

type IconType = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
const KPI_TONES = {
  default: { card: 'border-line', badge: 'bg-brand-50 text-brand-600 ring-brand-200', value: 'text-ink' },
  ok: { card: 'border-line', badge: 'bg-ok-bg text-ok ring-ok-line', value: 'text-ink' },
  warn: { card: 'border-warn-edge', badge: 'bg-warn-bg text-warn ring-warn-line', value: 'text-warn' },
  alert: { card: 'border-crit-edge', badge: 'bg-crit-bg text-crit ring-crit-line', value: 'text-crit' },
}
/** KPI tile: label, tabular figure, optional sub-line and link, with a soft icon badge top-right. warn/alert tint the border only when highlight is on. */
export function Kpi({ label, value, sub, icon: Icon, tone = 'default', highlight = true, to, linkText, children, compact }: {
  label: ReactNode; value: ReactNode; sub?: ReactNode; icon?: IconType; tone?: keyof typeof KPI_TONES; highlight?: boolean; to?: string; linkText?: string; children?: ReactNode; compact?: boolean
}) {
  const t = KPI_TONES[tone]; const hot = highlight && tone !== 'default' && tone !== 'ok'
  return <section className={cx('flex flex-col gap-1 rounded-xl border bg-surface p-4 shadow-card', hot ? t.card : 'border-line')}>
    <div className="flex items-start justify-between gap-3">
      <div className="line-clamp-2 min-h-9 text-sm font-medium leading-[1.125rem] text-ink-2">{label}</div>
      {Icon && <span className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1', t.badge)}><Icon className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden /></span>}
    </div>
    <div className={cx('kpi-value font-semibold tracking-tight', compact ? 'text-2xl' : 'text-3xl', hot ? t.value : 'text-ink')}>{value ?? '—'}</div>
    {sub && <div className="text-xs text-ink-muted">{sub}</div>}
    {children}
    {to && <Link className="mt-auto pt-1 text-sm font-medium text-brand-600 hover:text-brand-700" to={to}>{linkText ?? 'Details'} <span aria-hidden className="inline-block rtl:-scale-x-100">→</span></Link>}
  </section>
}

export const fmtDateTime = (v?: string | null) => (v ? new Date(v).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: facilityTimeZone() }) : '—')
export const fmtDate = (v?: string | null) => (v ? (v.length === 10 ? new Date(v + 'T00:00:00').toLocaleDateString('en-US', { dateStyle: 'medium' }) : new Date(v).toLocaleDateString('en-US', { dateStyle: 'medium', timeZone: facilityTimeZone() })) : '—')
