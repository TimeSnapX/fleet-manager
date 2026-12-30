import { MINUTE } from './time'

export const JOB_STATUSES = [
  'assigned', 'en_route', 'arrived', 'in_progress', 'complete', 'partial', 'failed', 'cancelled',
] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export const JOB_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  assigned: ['en_route', 'cancelled'],
  en_route: ['arrived', 'failed', 'cancelled'],
  arrived: ['in_progress', 'failed', 'cancelled'],
  in_progress: ['complete', 'partial', 'failed', 'cancelled'],
  complete: [], partial: [], failed: [], cancelled: [],
}

export type LocationSource = 'phone' | 'simulator' | 'telematics' | 'unavailable'
export interface Fix {
  lat: number
  lng: number
  accuracyM: number | null
}

export interface JobTransition {
  id: string
  from: JobStatus | null
  to: JobStatus
  at: string
  receivedAt: string
  location: Fix | null
  locationSource: LocationSource
  actor: string
  note: string
}

export interface Job {
  id: string
  reference: string
  customer: string
  address: string
  destination: { lat: number; lng: number }
  vehicleId: string
  driverId: string
  assignmentId: string | null
  pallets: number
  deliveryWindow: string
  status: JobStatus
  version: number
  createdAt: string
  history: JobTransition[]
}

export interface NewJob {
  id: string
  reference: string
  customer: string
  address: string
  destination: { lat: number; lng: number }
  vehicleId: string
  driverId: string
  assignmentId: string | null
  pallets: number
  deliveryWindow: string
  location: Fix | null
  locationSource: LocationSource
}

export interface TransitionRequest {
  /** Client-generated event id, used to make retries idempotent. */
  eventId: string
  jobId: string
  to: JobStatus
  expectedVersion: number
  at: string
  location: Fix | null
  locationSource: LocationSource
  note: string
}

export interface TelemetryPoint {
  vehicleId: string
  driverId: string | null
  lat: number
  lng: number
  speedKmh: number | null
  headingDeg: number | null
  accuracyM: number | null
  recordedAt: string
  source: Exclude<LocationSource, 'unavailable'>
  provider: string
  ended: boolean
}

/** Plug-in point for phone GPS, the demo simulator and commercial telematics. */
export interface TelemetryProvider {
  readonly id: string
  readonly label: string
  start(onPoints: (points: TelemetryPoint[]) => void, onError?: (error: Error) => void): () => void
}

/** Server-side polling adapters (Teletrac Navman, MiX, etc.) normalise vendor payloads to this. */
export interface TelemetryPoller {
  readonly id: string
  poll(signal?: AbortSignal): Promise<TelemetryPoint[]>
}

export interface LiveSnapshot {
  revision: number
  positions: TelemetryPoint[]
  jobs: Job[]
}

export class LiveError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
    this.name = 'LiveError'
  }
}

export const STALE_AFTER_MS = 2 * MINUTE
export const OFFLINE_AFTER_MS = 10 * MINUTE
export type Freshness = 'live' | 'stale' | 'offline'

export function freshness(p: TelemetryPoint | undefined, now: number): Freshness {
  if (!p || p.ended) return 'offline'
  const age = now - Date.parse(p.recordedAt)
  if (!Number.isFinite(age) || age >= OFFLINE_AFTER_MS) return 'offline'
  if (age >= STALE_AFTER_MS) return 'stale'
  return 'live'
}

export function isTerminal(s: JobStatus): boolean {
  return JOB_TRANSITIONS[s].length === 0
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function fail(message: string): never {
  throw new LiveError(message)
}
function str(v: unknown, name: string, max = 300, allowEmpty = false): string {
  if (typeof v !== 'string' || v.length > max || (!allowEmpty && !v.trim())) return fail(`Invalid ${name}`)
  return v
}
function id(v: unknown, name: string): string {
  const s = str(v, name, 100)
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return fail(`Invalid ${name}`)
  return s
}
function finite(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return fail(`Invalid ${name}`)
  return v
}
function nullableNum(v: unknown, name: string, min: number, max: number): number | null {
  return v === null || v === undefined ? null : finite(v, name, min, max)
}
function timestamp(v: unknown, name: string): string {
  const s = str(v, name, 40)
  if (!Number.isFinite(Date.parse(s))) return fail(`Invalid ${name}`)
  return new Date(s).toISOString()
}

export function parseFix(v: unknown): Fix | null {
  if (v === null || v === undefined) return null
  if (!isRecord(v)) return fail('Invalid location')
  return {
    lat: finite(v.lat, 'latitude', -90, 90),
    lng: finite(v.lng, 'longitude', -180, 180),
    accuracyM: nullableNum(v.accuracyM, 'accuracy', 0, 1_000_000),
  }
}

function source(v: unknown, fix: Fix | null): LocationSource {
  if (v !== 'phone' && v !== 'simulator' && v !== 'telematics' && v !== 'unavailable') return fail('Invalid location source')
  if ((fix === null) !== (v === 'unavailable')) return fail('Location and location source do not match')
  return v
}

export function parseTelemetry(v: unknown): TelemetryPoint {
  if (!isRecord(v)) return fail('Invalid telemetry')
  if (v.source !== 'phone' && v.source !== 'simulator' && v.source !== 'telematics') return fail('Invalid telemetry source')
  return {
    vehicleId: id(v.vehicleId, 'vehicle'),
    driverId: v.driverId === null || v.driverId === undefined ? null : id(v.driverId, 'driver'),
    lat: finite(v.lat, 'latitude', -90, 90),
    lng: finite(v.lng, 'longitude', -180, 180),
    speedKmh: nullableNum(v.speedKmh, 'speed', 0, 300),
    headingDeg: nullableNum(v.headingDeg, 'heading', 0, 360),
    accuracyM: nullableNum(v.accuracyM, 'accuracy', 0, 1_000_000),
    recordedAt: timestamp(v.recordedAt, 'recorded time'),
    source: v.source,
    provider: str(v.provider, 'provider', 100),
    ended: v.ended === true,
  }
}

export function parseNewJob(v: unknown): NewJob {
  if (!isRecord(v) || !isRecord(v.destination)) return fail('Invalid job')
  const location = parseFix(v.location)
  return {
    id: id(v.id, 'job id'),
    reference: str(v.reference, 'reference', 60),
    customer: str(v.customer, 'customer', 160),
    address: str(v.address, 'address', 300),
    destination: {
      lat: finite(v.destination.lat, 'destination latitude', -90, 90),
      lng: finite(v.destination.lng, 'destination longitude', -180, 180),
    },
    vehicleId: id(v.vehicleId, 'vehicle'),
    driverId: id(v.driverId, 'driver'),
    assignmentId: v.assignmentId === null || v.assignmentId === undefined ? null : id(v.assignmentId, 'assignment'),
    pallets: (() => {
      const n = finite(v.pallets, 'pallets', 0, 100)
      if (!Number.isInteger(n)) return fail('Pallets must be a whole number')
      return n
    })(),
    deliveryWindow: str(v.deliveryWindow ?? '', 'delivery window', 100, true),
    location,
    locationSource: source(v.locationSource, location),
  }
}

export function parseTransition(v: unknown): TransitionRequest {
  if (!isRecord(v)) return fail('Invalid transition')
  if (!JOB_STATUSES.includes(v.to as JobStatus)) return fail('Invalid job status')
  const location = parseFix(v.location)
  return {
    eventId: id(v.eventId, 'event id'),
    jobId: id(v.jobId, 'job id'),
    to: v.to as JobStatus,
    expectedVersion: finite(v.expectedVersion, 'version', 1, Number.MAX_SAFE_INTEGER),
    at: timestamp(v.at, 'transition time'),
    location,
    locationSource: source(v.locationSource, location),
    note: str(v.note ?? '', 'note', 1000, true),
  }
}

export function createJob(input: NewJob, actor: string, now: number): Job {
  const j = parseNewJob(input)
  const at = new Date(now).toISOString()
  return {
    id: j.id, reference: j.reference, customer: j.customer, address: j.address, destination: j.destination,
    vehicleId: j.vehicleId, driverId: j.driverId, assignmentId: j.assignmentId, pallets: j.pallets,
    deliveryWindow: j.deliveryWindow, status: 'assigned', version: 1, createdAt: at,
    history: [{
      id: `${j.id}-created`.slice(0, 100), from: null, to: 'assigned', at, receivedAt: at,
      location: j.location, locationSource: j.locationSource, actor, note: 'Job assigned',
    }],
  }
}

export function applyTransition(job: Job, input: TransitionRequest, actor: string, now: number): Job {
  const r = parseTransition(input)
  if (r.jobId !== job.id) throw new LiveError('Job does not match transition')
  if (job.history.some((h) => h.id === r.eventId)) return job
  if (r.expectedVersion !== job.version) {
    throw new LiveError('This job was changed by someone else. Review its latest status and try again.', 409)
  }
  if (!JOB_TRANSITIONS[job.status].includes(r.to)) {
    throw new LiveError(`Cannot change a job from ${job.status.replaceAll('_', ' ')} to ${r.to.replaceAll('_', ' ')}`, 409)
  }
  if ((r.to === 'failed' || r.to === 'partial' || r.to === 'cancelled') && !r.note.trim()) {
    throw new LiveError('Add a reason for a failed, partial or cancelled delivery.')
  }
  const at = Date.parse(r.at)
  if (at > now + 5 * MINUTE) throw new LiveError('Transition time is in the future.')
  const last = job.history[job.history.length - 1]
  if (last && at < Date.parse(last.at)) throw new LiveError('Transition time is earlier than the previous status change.')
  return {
    ...job,
    status: r.to,
    version: job.version + 1,
    history: [...job.history, {
      id: r.eventId, from: job.status, to: r.to, at: r.at, receivedAt: new Date(now).toISOString(),
      location: r.location, locationSource: r.locationSource, actor, note: r.note.trim(),
    }],
  }
}

/** Ignore out-of-order telemetry so an older point never replaces a newer one. */
export function isNewerPosition(next: TelemetryPoint, current: TelemetryPoint | undefined): boolean {
  return !current || Date.parse(next.recordedAt) >= Date.parse(current.recordedAt)
}

export function bearing(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad)
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
    Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad)
  return (Math.atan2(y, x) / rad + 360) % 360
}

export function compass(deg: number | null): string {
  if (deg === null) return '—'
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  return `${Math.round(deg) % 360}° ${names[Math.round(deg / 45) % 8] ?? 'N'}`
}
