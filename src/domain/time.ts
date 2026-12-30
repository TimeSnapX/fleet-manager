export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
const BRISBANE_OFFSET = 10 * HOUR // Queensland has no daylight saving.

export function today(now: number | Date = Date.now()): string {
  const ms = typeof now === 'number' ? now : now.getTime()
  return new Date(ms + BRISBANE_OFFSET).toISOString().slice(0, 10)
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(value + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10)
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY)
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  if (isDate(value)) {
    return new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(value + 'T00:00:00Z'))
  }
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return value
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Australia/Brisbane',
  }).format(d)
}

export function formatTime(value: string | number): string {
  return new Intl.DateTimeFormat('en-AU', {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false, timeZone: 'Australia/Brisbane',
  }).format(new Date(value))
}

export function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  return Number.isNaN(t) ? '' : new Date(t + BRISBANE_OFFSET).toISOString().slice(0, 16)
}

export function fromLocalInput(value: string): string {
  if (!value) return ''
  const t = Date.parse(value + ':00+10:00')
  return Number.isNaN(t) ? '' : new Date(t).toISOString()
}

export function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / MINUTE))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (s < 10) return 'just now'
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function money(n: number): string {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 2 }).format(n)
}
export function num(n: number, digits = 0): string {
  return new Intl.NumberFormat('en-AU', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n)
}
export function label(value: string): string {
  const special: Record<string, string> = {
    en_route: 'En route', stationary_rest: 'Stationary rest', prime_mover: 'Prime mover',
    off_road: 'Off road', in_repair: 'In repair', awaiting_signoff: 'Awaiting sign-off',
    na: 'N/A', adblue: 'AdBlue', chep: 'CHEP', lr: 'LR', mr: 'MR', hr: 'HR', hc: 'HC', mc: 'MC',
  }
  if (special[value]) return special[value]
  if (['LR', 'MR', 'HR', 'HC', 'MC', 'CHEP', 'QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT'].includes(value)) return value
  if (value === 'bfm') return 'BFM'
  if (value === 'ach') return 'Alternative compliance hours'
  const s = value.replaceAll('_', ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
