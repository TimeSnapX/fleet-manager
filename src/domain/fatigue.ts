import type { FatigueEntry } from './types'
import { DAY, HOUR, MINUTE, duration } from './time'

/**
 * High-level advisory assessment against NHVR standard hours for solo drivers.
 * Not a legal work diary and not a complete compliance calculation.
 */
export interface FatigueRule {
  key: string
  label: string
  windowMs: number
  maxWorkMs: number
  minRestMs: number
}

export const STANDARD_RULES: readonly FatigueRule[] = [
  { key: '5.5h', label: '5½ hours', windowMs: 5.5 * HOUR, maxWorkMs: 5.25 * HOUR, minRestMs: 15 * MINUTE },
  { key: '8h', label: '8 hours', windowMs: 8 * HOUR, maxWorkMs: 7.5 * HOUR, minRestMs: 30 * MINUTE },
  { key: '11h', label: '11 hours', windowMs: 11 * HOUR, maxWorkMs: 10 * HOUR, minRestMs: 60 * MINUTE },
  { key: '24h', label: '24 hours', windowMs: 24 * HOUR, maxWorkMs: 12 * HOUR, minRestMs: 7 * HOUR },
  { key: '7d', label: '7 days', windowMs: 7 * DAY, maxWorkMs: 72 * HOUR, minRestMs: 24 * HOUR },
  { key: '14d', label: '14 days', windowMs: 14 * DAY, maxWorkMs: 144 * HOUR, minRestMs: 48 * HOUR },
]

export type FatigueLevel = 'ok' | 'warning' | 'breach' | 'no_data'

export interface FatigueWindow {
  rule: FatigueRule
  workMs: number
  restMs: number
  unknownMs: number
  level: 'ok' | 'warning' | 'breach'
}

export interface FatigueAssessment {
  level: FatigueLevel
  windows: FatigueWindow[]
  messages: { level: 'warning' | 'breach'; text: string }[]
  current: FatigueEntry | null
  sinceLongRestMs: number | null
}

export function entryEnd(e: FatigueEntry, now: number): number {
  return e.end ? Date.parse(e.end) : now
}

export function validateFatigue(candidate: Pick<FatigueEntry, 'id' | 'driverId' | 'start' | 'end'>, all: FatigueEntry[], now: number): void {
  const s = Date.parse(candidate.start)
  const e = candidate.end === null ? null : Date.parse(candidate.end)
  if (!Number.isFinite(s) || (e !== null && !Number.isFinite(e))) throw new Error('Enter valid start and end times.')
  if (s > now + MINUTE) throw new Error('A work or rest period cannot start in the future.')
  if (e !== null && e <= s) throw new Error('End time must be after the start time.')
  if (e !== null && e > now + MINUTE) throw new Error('End time cannot be in the future.')
  const end = e ?? Infinity
  for (const o of all) {
    if (o.driverId !== candidate.driverId || o.id === candidate.id || o.deletedAt) continue
    const os = Date.parse(o.start)
    const oe = o.end === null ? Infinity : Date.parse(o.end)
    if (s < oe && os < end) throw new Error('This period overlaps another work or rest entry for this driver.')
  }
}

function overlap(a: number, b: number, c: number, d: number): number {
  return Math.max(0, Math.min(b, d) - Math.max(a, c))
}

interface Segment { start: number; end: number; kind: FatigueEntry['kind'] }

/** Merge adjacent periods of the same kind; treat recorded rests under 15 minutes as work. */
function normalise(entries: FatigueEntry[], now: number): Segment[] {
  const sorted = entries
    .map((e) => ({ start: Date.parse(e.start), end: Math.min(entryEnd(e, now), now), kind: e.kind }))
    .filter((e) => e.end > e.start)
    .sort((a, b) => a.start - b.start)

  // Join consecutive rest entries when testing whether a break lasted 15 minutes.
  const out: Segment[] = []
  let i = 0
  while (i < sorted.length) {
    const first = sorted[i]
    if (!first) break
    let j = i + 1
    let end = first.end
    if (first.kind !== 'work') {
      while (j < sorted.length) {
        const n = sorted[j]
        if (!n || n.kind === 'work' || n.start !== end) break
        end = n.end
        j++
      }
      if (end - first.start < 15 * MINUTE) {
        out.push({ start: first.start, end, kind: 'work' })
      } else {
        out.push(...sorted.slice(i, j))
      }
    } else {
      out.push(first)
    }
    i = j
  }
  const merged: Segment[] = []
  for (const s of out) {
    const last = merged[merged.length - 1]
    if (last && last.kind === s.kind && last.end === s.start) last.end = s.end
    else merged.push({ ...s })
  }
  return merged
}

export function assessFatigue(driverId: string, all: FatigueEntry[], now: number): FatigueAssessment {
  const entries = all.filter((e) => e.driverId === driverId && !e.deletedAt)
  const segs = normalise(entries, now)
  const current = entries.find((e) => e.end === null) ?? entries.find((e) => Date.parse(e.start) <= now && entryEnd(e, now) > now) ?? null
  const messages: FatigueAssessment['messages'] = []

  const windows: FatigueWindow[] = STANDARD_RULES.map((rule) => {
    const from = now - rule.windowMs
    let workMs = 0
    let restMs = 0
    for (const s of segs) {
      const ms = overlap(s.start, s.end, from, now)
      if (s.kind === 'work') workMs += ms
      else restMs += ms
    }
    let level: FatigueWindow['level'] = 'ok'
    if (workMs > rule.maxWorkMs) {
      level = 'breach'
      messages.push({ level, text: `${duration(workMs)} worked in the last ${rule.label}; limit ${duration(rule.maxWorkMs)}.` })
    } else {
      const remaining = rule.maxWorkMs - workMs
      const threshold = rule.windowMs <= 11 * HOUR ? 30 * MINUTE : rule.windowMs <= DAY ? HOUR : 6 * HOUR
      if (remaining <= threshold) {
        level = 'warning'
        messages.push({ level, text: `${duration(remaining)} of work left in the rolling ${rule.label} window.` })
      }
    }
    return { rule, workMs, restMs, unknownMs: Math.max(0, rule.windowMs - workMs - restMs), level }
  })

  // Longest stretches of stationary rest.
  const longRests = segs.filter((s) => s.kind === 'stationary_rest')
  let sinceLongRestMs: number | null = null
  const seven = [...longRests].reverse().find((s) => s.end - s.start >= 7 * HOUR)
  if (seven) {
    sinceLongRestMs = now - seven.end
    if (sinceLongRestMs > DAY) {
      messages.push({ level: 'breach', text: 'No 7-hour continuous stationary rest recorded in the last 24 hours.' })
    } else if (sinceLongRestMs > 22 * HOUR) {
      messages.push({ level: 'warning', text: 'A 7-hour continuous stationary rest is due within 2 hours.' })
    }
  }

  const recent = segs.some((s) => s.end > now - 14 * DAY)
  if (recent && !seven) {
    messages.push({ level: 'warning', text: 'No 7-hour continuous stationary rest is recorded. Check the work diary.' })
  }

  if (recent) {
    const dayRests = longRests.filter((s) => s.end - s.start >= DAY)
    const coveredFrom = segs[0]?.start ?? now
    const has = (days: number, need: number) =>
      dayRests.filter((s) => Math.min(s.end, now) - Math.max(s.start, now - days * DAY) > 0).length >= need
    // Warn only when the log covers the full period, to avoid alarming on a newly started log.
    if (now - coveredFrom >= 7 * DAY && !has(7, 1)) {
      messages.push({ level: 'warning', text: 'No 24-hour continuous stationary rest recorded in the last 7 days.' })
    }
    if (now - coveredFrom >= 14 * DAY && !has(14, 2)) {
      messages.push({ level: 'warning', text: 'Fewer than two 24-hour continuous stationary rests recorded in the last 14 days.' })
    }
  }

  let level: FatigueLevel = recent ? 'ok' : 'no_data'
  if (messages.some((m) => m.level === 'warning')) level = 'warning'
  if (messages.some((m) => m.level === 'breach')) level = 'breach'
  // Show the most urgent message first while keeping stable order within each level.
  messages.sort((a, b) => (a.level === b.level ? 0 : a.level === 'breach' ? -1 : 1))
  return { level, windows, messages, current, sinceLongRestMs }
}
