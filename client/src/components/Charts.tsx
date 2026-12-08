import { useState } from 'react'

/**
 * Report charts (spec 2.5.1 "Report viewer with charts"). Categorical colours in fixed order (validated palette);
 * thin 2px lines with ringed markers, recessive grid, hover tooltips, a legend plus end-of-line labels, and every
 * chart is paired with a data table on the page because several hues sit below 3:1 against white.
 */
export const CATEGORICAL = ['#0284c7', '#f47230', '#00b894', '#f2a600', '#ee7fac'] as const
const INK = 'var(--color-ink)', INK2 = 'var(--color-ink-2)', GRID = 'var(--color-line)'

function niceMax(v: number) {
  if (v <= 0) return 1
  const mag = 10 ** Math.floor(Math.log10(v)); const n = v / mag
  return ([1, 2, 2.5, 5, 10].find((m) => n <= m) ?? 10) * mag
}

export interface TrendSeries { name: string; values: number[] }
export function TrendChart({ title, labels, series, height = 220, valueSuffix = '' }: { title: string; labels: string[]; series: TrendSeries[]; height?: number; valueSuffix?: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 760, H = height, P = { l: 40, r: 110, t: 12, b: 26 }
  const max = niceMax(Math.max(0, ...series.flatMap((s) => s.values)))
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max]
  const n = labels.length
  const x = (i: number) => (n <= 1 ? (P.l + W - P.r) / 2 : P.l + (i / (n - 1)) * (W - P.l - P.r))
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b)
  // end labels: nudge apart so they don't collide
  const ends = series.map((s, i) => ({ i, y: y(s.values[n - 1] ?? 0) })).sort((a, b) => a.y - b.y)
  for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 12) ends[k].y = ends[k - 1].y + 12
  const endY = new Map(ends.map((e) => [e.i, e.y]))
  return <figure className="relative">
    <figcaption className="mb-1 flex flex-wrap items-center justify-between gap-2 text-sm font-medium" style={{ color: INK }}>{title}
      {series.length > 1 && <span className="flex flex-wrap gap-3 text-xs font-normal" style={{ color: INK2 }}>{series.map((s, i) =>
        <span key={s.name} className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: CATEGORICAL[i] }} />{s.name}</span>)}</span>}
    </figcaption>
    <svg style={{ direction: 'ltr' }} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${title}. Values are listed in the table below.`} onMouseLeave={() => setHover(null)}>
      {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke={GRID} />
        <text x={P.l - 6} y={y(t) + 3} fontSize={10} textAnchor="end" fill={INK2}>{Math.round(t * 10) / 10}</text></g>)}
      {n > 0 && <><text x={x(0)} y={H - 8} fontSize={10} fill={INK2}>{labels[0]}</text>
        {n > 1 && <text x={x(n - 1)} y={H - 8} fontSize={10} fill={INK2} textAnchor="end">{labels[n - 1]}</text>}</>}
      {series.map((s, si) => <g key={s.name}>
        {n > 1 && <polyline fill="none" stroke={CATEGORICAL[si]} strokeWidth={2} strokeLinejoin="round" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} />}
        {n <= 16 && s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={3.5} fill={CATEGORICAL[si]} stroke="var(--color-surface)" strokeWidth={2} />)}
        {n > 0 && <text x={W - P.r + 6} y={(endY.get(si) ?? 0) + 3} fontSize={10} fill={INK}>{series.length > 1 ? `${s.name.slice(0, 14)} ${s.values[n - 1]}` : s.values[n - 1]}</text>}
      </g>)}
      {labels.map((_, i) => <rect key={i} x={x(i) - (W - P.l - P.r) / Math.max(1, n - 1) / 2} y={P.t} width={(W - P.l - P.r) / Math.max(1, n - 1)} height={H - P.t - P.b} fill="transparent" onMouseEnter={() => setHover(i)} />)}
      {hover != null && <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={INK2} strokeDasharray="2 2" pointerEvents="none" />}
    </svg>
    {hover != null && <div className="pointer-events-none absolute left-12 top-7 rounded border bg-surface px-2 py-1 text-xs shadow" style={{ color: INK }}>
      <div style={{ color: INK2 }}>{labels[hover]}</div>
      {series.map((s, i) => <div key={s.name}><span className="me-1 inline-block h-2 w-2 rounded-full" style={{ background: CATEGORICAL[i] }} />{s.name}: <b>{s.values[hover]}{valueSuffix}</b></div>)}
    </div>}
  </figure>
}

/** Horizontal bars for ranked categories (one measure, one hue), value labels at the bar end. */
export function RankBars({ title, rows, valueSuffix = '' }: { title: string; rows: { label: string; value: number; note?: string }[]; valueSuffix?: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const max = Math.max(1, ...rows.map((r) => r.value))
  return <figure>
    <figcaption className="mb-2 text-sm font-medium" style={{ color: INK }}>{title}</figcaption>
    {rows.length === 0 && <p className="text-sm text-slate-500">No data for this period.</p>}
    <ul className="space-y-1.5" aria-label={title}>
      {rows.map((r, i) => <li key={r.label} className="grid grid-cols-[minmax(0,12rem)_1fr] items-center gap-2 text-xs" onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} title={r.note}>
        <span className="truncate" style={{ color: INK }}>{r.label}</span>
        <span className="flex items-center gap-2">
          <span className="h-3 rounded-r" style={{ width: `${Math.max(1, (r.value / max) * 85)}%`, background: hover === i ? '#0369a1' : '#0284c7' }} />
          <span style={{ color: INK }}>{r.value}{valueSuffix}</span>
        </span>
      </li>)}
    </ul>
  </figure>
}

/** Column bars over an ordered axis (e.g. hour of day). */
export function ColumnBars({ title, rows, height = 160 }: { title: string; rows: { label: string; value: number }[]; height?: number }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 760, H = height, P = { l: 36, r: 8, t: 10, b: 22 }
  const max = niceMax(Math.max(0, ...rows.map((r) => r.value)))
  const step = (W - P.l - P.r) / Math.max(1, rows.length); const bw = Math.max(2, step - 2)
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b)
  return <figure className="relative">
    <figcaption className="mb-1 text-sm font-medium" style={{ color: INK }}>{title}</figcaption>
    {rows.every((r) => !r.value) && <p className="text-sm text-slate-500">No data for this period.</p>}
    {rows.some((r) => r.value) && <svg style={{ direction: 'ltr' }} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
      {[0, max / 2, max].map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke={GRID} /><text x={P.l - 4} y={y(t) + 3} fontSize={10} textAnchor="end" fill={INK2}>{t}</text></g>)}
      {rows.map((r, i) => { const x0 = P.l + i * step + 1; const h = H - P.b - y(r.value); const rr = Math.min(4, h, bw / 2)
        return <g key={r.label} onMouseEnter={() => setHover(i)}>
          <rect x={x0 - 1} y={P.t} width={step} height={H - P.t - P.b} fill="transparent" />
          {h > 0 && <path d={`M${x0},${H - P.b} v${-(h - rr)} q0,-${rr} ${rr},-${rr} h${bw - 2 * rr} q${rr},0 ${rr},${rr} v${h - rr} z`} fill={hover === i ? '#0369a1' : '#0284c7'} />}
          {(i % Math.ceil(rows.length / 12) === 0) && <text x={i === 0 ? x0 : i === rows.length - 1 ? x0 + bw : x0 + bw / 2} y={H - 8} fontSize={10} textAnchor={i === 0 ? 'start' : i === rows.length - 1 ? 'end' : 'middle'} fill={INK2}>{r.label}</text>}
        </g> })}
    </svg>}
    {hover != null && <div className="pointer-events-none absolute right-2 top-6 rounded border bg-surface px-2 py-1 text-xs shadow">{rows[hover].label}: <b>{rows[hover].value}</b></div>}
  </figure>
}

export function Stat({ label, value, hint, tone }: { label: string; value: string | number | null | undefined; hint?: string; tone?: 'warn' }) {
  return <div className={`rounded-xl border bg-surface p-3 shadow-card ${tone === 'warn' ? 'border-warn-edge' : 'border-line'}`}>
    <div className="text-xs font-medium text-ink-2">{label}</div>
    <div className={`kpi-value mt-1 text-2xl font-semibold tracking-tight ${tone === 'warn' ? 'text-warn' : 'text-ink'}`}>{value ?? '—'}</div>
    {hint && <div className="text-xs text-ink-muted">{hint}</div>}
  </div>
}
