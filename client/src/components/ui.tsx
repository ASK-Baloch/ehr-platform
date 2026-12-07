import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

export function Button({ variant = 'primary', size = 'md', className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md' }) {
  return <button {...p} className={cx('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:opacity-50 disabled:cursor-not-allowed',
    size === 'sm' ? 'px-2.5 py-1 text-sm' : 'px-4 py-2 text-sm',
    variant === 'primary' && 'bg-brand-600 text-white hover:bg-brand-700',
    variant === 'secondary' && 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
    variant === 'danger' && 'bg-red-600 text-white hover:bg-red-700',
    variant === 'ghost' && 'text-slate-600 hover:bg-slate-100', className)} />
}

export function Field({ label, error, hint, children, id }: { label: string; error?: string | null; hint?: string; children: (id: string) => ReactNode; id?: string }) {
  const gen = useId(); const fid = id ?? gen
  return <div className="space-y-1">
    <label htmlFor={fid} className="block text-sm font-medium text-slate-700">{label}</label>
    {children(fid)}
    {hint && !error && <p className="text-xs text-slate-500">{hint}</p>}
    {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
  </div>
}

const inputCls = 'block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100'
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
  return <section className={cx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}>
    {(title || actions) && <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
      <h2 className="text-sm font-semibold text-slate-800">{title}</h2><div className="flex gap-2">{actions}</div></header>}
    <div className="p-4">{children}</div>
  </section>
}

export function Badge({ tone = 'slate', children }: { tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue'; children: ReactNode }) {
  const tones = { slate: 'bg-slate-100 text-slate-700', green: 'bg-green-100 text-green-800', red: 'bg-red-100 text-red-800', amber: 'bg-amber-100 text-amber-800', blue: 'bg-blue-100 text-blue-800' }
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', tones[tone])}>{children}</span>
}

export function Alert({ tone = 'red', children }: { tone?: 'red' | 'green' | 'amber' | 'blue'; children: ReactNode }) {
  if (!children) return null
  const tones = { red: 'border-red-200 bg-red-50 text-red-800', green: 'border-green-200 bg-green-50 text-green-800', amber: 'border-amber-200 bg-amber-50 text-amber-900', blue: 'border-blue-200 bg-blue-50 text-blue-800' }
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
  return <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 pt-16" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cx('w-full rounded-lg bg-white shadow-xl', wide ? 'max-w-3xl' : 'max-w-lg')}>
      <header className="flex items-center justify-between border-b px-5 py-3"><h2 className="font-semibold">{title}</h2>
        <button onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-500 hover:bg-slate-100">✕</button></header>
      <div className="p-5">{children}</div>
    </div>
  </div>
}

export interface Column<T> { key: string; header: string; render?: (row: T) => ReactNode; className?: string }
export function Table<T>({ columns, rows, rowKey, empty = 'No records', onRowClick }: { columns: Column<T>[]; rows: T[]; rowKey: (r: T) => string | number; empty?: string; onRowClick?: (r: T) => void }) {
  return <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable table">
    <table className="min-w-full divide-y divide-slate-200 text-sm">
      <thead className="bg-slate-50"><tr>{columns.map((c) => <th key={c.key} scope="col" className={cx('px-3 py-2 text-start text-xs font-semibold uppercase tracking-wide text-slate-600', c.className)}>{c.header}</th>)}</tr></thead>
      <tbody className="divide-y divide-slate-100 bg-white">
        {rows.length === 0 && <tr><td colSpan={columns.length} className="px-3 py-6 text-center text-slate-500">{empty}</td></tr>}
        {rows.map((r) => <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx(onRowClick && 'cursor-pointer hover:bg-slate-50')}>
          {columns.map((c) => <td key={c.key} className={cx('px-3 py-2 align-top', c.className)}>{c.render ? c.render(r) : String((r as any)[c.key] ?? '')}</td>)}
        </tr>)}
      </tbody>
    </table>
  </div>
}

export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return <div className="flex items-center justify-between pt-3 text-sm text-slate-600">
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
    <div><h1 className="text-xl font-semibold text-slate-900">{title}</h1>{subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}</div>
    <div className="flex gap-2">{actions}</div>
  </div>
}

export const fmtDateTime = (v?: string | null) => (v ? new Date(v).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '—')
export const fmtDate = (v?: string | null) => (v ? new Date(v.length === 10 ? v + 'T00:00:00' : v).toLocaleDateString('en-US', { dateStyle: 'medium' }) : '—')
