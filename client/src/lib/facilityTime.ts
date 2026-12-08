/**
 * Dates and times in the facility's time zone (Settings → facility.timezone), not the browser's.
 * Schedules, "today" dashboards and reports are defined in facility time; a user opening the app from
 * another time zone (remote staff, a reviewer abroad) must still see the facility's day and clock.
 * The zone arrives with the signed-in user's profile; until then everything falls back to the browser zone.
 */
let zone: string | undefined

export function setFacilityTimeZone(tz?: string | null) {
  try { if (tz) new Intl.DateTimeFormat('en-US', { timeZone: tz }); zone = tz || undefined } catch { zone = undefined }
}
export const facilityTimeZone = () => zone

/** YYYY-MM-DD of an instant in facility time (defaults to now). */
export const facilityDate = (v: string | number | Date = new Date()) => new Date(v).toLocaleDateString('en-CA', { timeZone: zone })
export const facilityToday = () => facilityDate()
/** Facility "today" shifted by whole days, as YYYY-MM-DD. */
export const facilityDayOffset = (days: number) => {
  const [y, m, d] = facilityToday().split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}
/** Hour and minute of an instant on the facility clock (for placing items on a calendar grid). */
export function facilityClock(v: string | number | Date) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(v))
  return { hours: Number(p.find((x) => x.type === 'hour')?.value ?? 0), minutes: Number(p.find((x) => x.type === 'minute')?.value ?? 0) }
}
/** "3:05 PM" on the facility clock. */
export const fmtTime = (v: string | number | Date, opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }) =>
  new Date(v).toLocaleTimeString('en-US', { ...opts, timeZone: zone })
