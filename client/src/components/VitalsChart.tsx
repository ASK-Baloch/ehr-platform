import { useState } from 'react'
import { facilityTimeZone } from '../lib/facilityTime'

/** F-058: vitals trends (small multiples, one measure per chart) and pediatric growth by age. */
export interface Series { name: string; color: string; points: { x: number; y: number; label: string }[] }

const W = 320, H = 150, PAD = { l: 36, r: 56, t: 10, b: 22 }
const INK = 'var(--color-ink)', INK2 = 'var(--color-ink-2)', GRID = 'var(--color-line)'
export const SERIES_COLORS = ['#0284c7', '#f47230'] // validated pair (light surface)

function niceTicks(min: number, max: number, n = 4) {
  if (min === max) { const pad = Math.max(1, Math.abs(min) * 0.05); min -= pad; max += pad }
  const span = max - min || 1; const step0 = span / n; const mag = 10 ** Math.floor(Math.log10(step0))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n) ?? step0
  const out = []; for (let v = Math.floor(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  return out
}

export function LineChart({ title, unit, series, band, xFormat }: { title: string; unit: string; series: Series[]; band?: [number, number]; xFormat: (x: number) => string }) {
  const [hover, setHover] = useState<{ s: number; i: number } | null>(null)
  const all = series.flatMap((s) => s.points)
  if (!all.length) return null
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y).concat(band ?? [])
  const x0 = Math.min(...xs), x1 = Math.max(...xs); const ticks = niceTicks(Math.min(...ys), Math.max(...ys))
  const y0 = ticks[0], y1 = ticks[ticks.length - 1]
  const sx = (x: number) => (x1 === x0 ? (PAD.l + W - PAD.r) / 2 : PAD.l + ((x - x0) / (x1 - x0)) * (W - PAD.l - PAD.r))
  const sy = (y: number) => PAD.t + (1 - (y - y0) / (y1 - y0 || 1)) * (H - PAD.t - PAD.b)
  const hp = hover ? series[hover.s].points[hover.i] : null
  return <figure className="relative rounded-md border bg-surface p-2">
    <figcaption className="mb-1 flex items-center justify-between text-sm font-medium" style={{ color: INK }}>
      <span>{title} <span className="font-normal" style={{ color: INK2 }}>({unit})</span></span>
      {series.length > 1 && <span className="flex gap-3 text-xs font-normal" style={{ color: INK2 }}>
        {series.map((s) => <span key={s.name} className="flex items-center gap-1"><span className="inline-block h-0.5 w-3" style={{ background: s.color }} />{s.name}</span>)}</span>}
    </figcaption>
    <svg style={{ direction: 'ltr' }} viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${title} trend`} onMouseLeave={() => setHover(null)}>
      {band && <rect x={PAD.l} width={W - PAD.l - PAD.r} y={sy(band[1])} height={Math.max(0, sy(band[0]) - sy(band[1]))} fill="var(--color-chrome)" />}
      {ticks.map((t) => <g key={t}><line x1={PAD.l} x2={W - PAD.r} y1={sy(t)} y2={sy(t)} stroke={GRID} strokeWidth={1} />
        <text x={PAD.l - 4} y={sy(t) + 3} textAnchor="end" fontSize={9} fill={INK2}>{t}</text></g>)}
      <text x={PAD.l} y={H - 6} fontSize={9} fill={INK2}>{xFormat(x0)}</text>
      {x1 !== x0 && <text x={W - PAD.r} y={H - 6} fontSize={9} fill={INK2} textAnchor="end">{xFormat(x1)}</text>}
      {series.map((s, si) => {
        const last = s.points[s.points.length - 1]
        return <g key={s.name}>
          {s.points.length > 1 && <polyline fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} />}
          {s.points.map((p, i) => <g key={i}>
            <circle cx={sx(p.x)} cy={sy(p.y)} r={4} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />
            <circle cx={sx(p.x)} cy={sy(p.y)} r={12} fill="transparent" onMouseEnter={() => setHover({ s: si, i })} />
          </g>)}
          {last && <text x={sx(last.x) + 8} y={sy(last.y) + 3} fontSize={10} fill={INK}>{series.length > 1 ? `${s.name} ${last.y}` : last.y}</text>}
        </g>
      })}
      {hp && <line x1={sx(hp.x)} x2={sx(hp.x)} y1={PAD.t} y2={H - PAD.b} stroke={INK2} strokeWidth={1} strokeDasharray="2 2" pointerEvents="none" />}
    </svg>
    {hp && <div className="pointer-events-none absolute right-2 top-8 rounded border bg-surface px-2 py-1 text-xs shadow" style={{ color: INK }}>
      <div style={{ color: INK2 }}>{hp.label}</div>
      {series.map((s) => { const p = s.points.find((q) => q.x === hp.x); return p ? <div key={s.name}><span className="me-1 inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.name}: <b>{p.y}</b> {unit}</div> : null })}
    </div>}
  </figure>
}

const dateLabel = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit', timeZone: facilityTimeZone() })
const ageLabel = (m: number) => (m < 24 ? `${Math.round(m)} mo` : `${Math.round((m / 12) * 10) / 10} y`)

/** Trends for adults; growth by age for patients under 18. */
export default function VitalsTrends({ rows, pediatric }: { rows: any[]; pediatric: boolean }) {
  if (!rows.length) return <p className="text-sm text-slate-500">No vital signs recorded yet.</p>
  const pts = (key: string, conv: (v: number) => number = (v) => v, byAge = false) => rows.filter((r) => r[key] != null).map((r) => ({
    x: byAge ? Number(r.age_months) : new Date(r.created_at).getTime(), y: Math.round(conv(Number(r[key])) * 10) / 10,
    label: byAge ? `Age ${ageLabel(Number(r.age_months))} · ${new Date(r.created_at).toLocaleDateString('en-US', { timeZone: facilityTimeZone() })}` : new Date(r.created_at).toLocaleString('en-US', { timeZone: facilityTimeZone() }) }))
  const bp = rows.filter((r) => r.blood_pressure).map((r) => ({ r, s: r.blood_pressure.split('/').map(Number) }))
  const bpPts = (i: number) => bp.map(({ r, s }) => ({ x: new Date(r.created_at).getTime(), y: s[i], label: new Date(r.created_at).toLocaleString('en-US', { timeZone: facilityTimeZone() }) }))
  const blue = SERIES_COLORS[0]
  const charts = pediatric ? [
    <LineChart key="w" title="Weight for age" unit="kg" xFormat={ageLabel} series={[{ name: 'Weight', color: blue, points: pts('weight_kg', undefined, true) }]} />,
    <LineChart key="h" title="Length/height for age" unit="cm" xFormat={ageLabel} series={[{ name: 'Height', color: blue, points: pts('height_cm', undefined, true) }]} />,
    <LineChart key="hc" title="Head circumference for age" unit="cm" xFormat={ageLabel} series={[{ name: 'Head', color: blue, points: pts('head_circumference_cm', undefined, true) }]} />,
    <LineChart key="b" title="BMI for age" unit="kg/m²" xFormat={ageLabel} series={[{ name: 'BMI', color: blue, points: pts('bmi', undefined, true) }]} />,
  ] : [
    <LineChart key="bp" title="Blood pressure" unit="mmHg" xFormat={dateLabel} band={[60, 140]}
      series={[{ name: 'Systolic', color: SERIES_COLORS[0], points: bpPts(0) }, { name: 'Diastolic', color: SERIES_COLORS[1], points: bpPts(1) }]} />,
    <LineChart key="p" title="Pulse" unit="bpm" xFormat={dateLabel} band={[50, 100]} series={[{ name: 'Pulse', color: blue, points: pts('pulse_bpm') }]} />,
    <LineChart key="w" title="Weight" unit="lb" xFormat={dateLabel} series={[{ name: 'Weight', color: blue, points: pts('weight_kg', (v) => v / 0.45359237) }]} />,
    <LineChart key="t" title="Temperature" unit="°F" xFormat={dateLabel} band={[95.9, 100.4]} series={[{ name: 'Temp', color: blue, points: pts('temperature_c', (v) => v * 9 / 5 + 32) }]} />,
    <LineChart key="s" title="SpO₂" unit="%" xFormat={dateLabel} band={[94, 100]} series={[{ name: 'SpO2', color: blue, points: pts('spo2_percent') }]} />,
    <LineChart key="bmi" title="BMI" unit="kg/m²" xFormat={dateLabel} band={[18.5, 30]} series={[{ name: 'BMI', color: blue, points: pts('bmi') }]} />,
  ]
  return <div>
    {!pediatric && <p className="mb-2 text-xs text-slate-500">Shaded band = typical adult range.</p>}
    {pediatric && <p className="mb-2 text-xs text-slate-500">Plotted by age. Compare against CDC/WHO percentile charts.</p>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{charts}</div>
  </div>
}
