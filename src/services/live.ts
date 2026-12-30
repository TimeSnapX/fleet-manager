import type {
  Fix, Job, LiveSnapshot, NewJob, TelemetryPoint, TelemetryProvider, TransitionRequest,
} from '../domain/live'
import { isNewerPosition } from '../domain/live'
import type { FleetSimulator } from './simulator'
import { newId } from './ids'

export type ConnectionState = 'demo' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected'

export interface LiveClient {
  readonly mode: 'demo' | 'remote'
  getSnapshot(): LiveSnapshot
  getConnection(): ConnectionState
  subscribe(listener: () => void): () => void
  createJob(job: NewJob): Promise<Job>
  transition(request: TransitionRequest): Promise<Job>
  report(point: TelemetryPoint): Promise<void>
  close(): void
}

export class DemoLiveClient implements LiveClient {
  readonly mode = 'demo' as const
  readonly simulator: FleetSimulator
  constructor(simulator: FleetSimulator) { this.simulator = simulator }
  getSnapshot() { return this.simulator.snapshot() }
  getConnection(): ConnectionState { return 'demo' }
  subscribe(l: () => void) { return this.simulator.subscribe(() => l()) }
  async createJob(job: NewJob) { return this.simulator.createJob(job) }
  async transition(r: TransitionRequest) { return this.simulator.transition(r) }
  async report(point: TelemetryPoint) {
    // Demo positions remain simulated; manual phone positions are not mixed into the demo.
    void point
  }
  close() { /* simulator stops when its last subscriber leaves */ }
}

export interface Session {
  role: 'manager' | 'driver' | 'telematics'
  name: string
  depot: string
  driverId?: string
  vehicleId?: string
}

export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

export class RemoteApi {
  readonly baseUrl: string
  private readonly token: string
  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.token = token
  }
  async call<T>(path: string, init?: { method?: 'POST'; body?: unknown }): Promise<T> {
    const response = await fetch(this.baseUrl + path, {
      method: init?.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    })
    const data = await response.json().catch(() => ({})) as { error?: string }
    if (!response.ok) throw new ApiError(data.error ?? `Server returned ${response.status}`, response.status)
    return data as T
  }
  socketUrl(): string {
    const base = this.baseUrl || window.location.origin
    return base.replace(/^http/, 'ws') + '/api/live'
  }
  protocols(): string[] { return ['fleet-manager', 'bearer.' + this.token] }
}

export class RemoteLiveClient implements LiveClient {
  readonly mode = 'remote' as const
  readonly api: RemoteApi
  private state: LiveSnapshot = { revision: 0, positions: [], jobs: [] }
  private connection: ConnectionState = 'connecting'
  private listeners = new Set<() => void>()
  private socket: WebSocket | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private ping: ReturnType<typeof setInterval> | null = null
  private attempts = 0
  private closed = false

  constructor(api: RemoteApi) {
    this.api = api
    this.connect()
  }
  getSnapshot() { return this.state }
  getConnection() { return this.connection }
  subscribe(l: () => void) {
    this.listeners.add(l)
    return () => { this.listeners.delete(l) }
  }
  private emit() { for (const l of this.listeners) l() }

  private connect() {
    if (this.closed) return
    let ws: WebSocket
    try {
      ws = new WebSocket(this.api.socketUrl(), this.api.protocols())
    } catch {
      this.schedule()
      return
    }
    this.socket = ws
    ws.onopen = () => {
      this.attempts = 0
      this.connection = 'connected'
      this.emit()
      if (this.ping) clearInterval(this.ping)
      this.ping = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping')
      }, 30_000)
    }
    ws.onmessage = (event) => {
      try {
        const m = JSON.parse(String(event.data)) as
          | { type: 'snapshot'; data: LiveSnapshot }
          | { type: 'positions'; positions: TelemetryPoint[]; revision: number }
          | { type: 'job'; job: Job; revision: number }
          | { type: 'registry' | 'pong' }
        if (m.type === 'snapshot') {
          this.state = m.data
          this.emit()
        } else if (m.type === 'positions') {
          const map = new Map(this.state.positions.map((p) => [p.vehicleId, p]))
          for (const p of m.positions) if (isNewerPosition(p, map.get(p.vehicleId))) map.set(p.vehicleId, p)
          this.state = { ...this.state, positions: [...map.values()], revision: Math.max(this.state.revision, m.revision) }
          this.emit()
        } else if (m.type === 'job') {
          this.putJob(m.job)
        }
      } catch {
        // Ignore malformed messages; the next reconnect sends a fresh snapshot.
      }
    }
    ws.onclose = () => {
      if (this.socket !== ws) return
      this.socket = null
      if (this.ping) clearInterval(this.ping)
      this.schedule()
    }
    ws.onerror = () => { ws.close() }
  }

  private schedule() {
    if (this.closed) return
    this.connection = 'reconnecting'
    this.emit()
    const delay = Math.min(30_000, 1000 * 2 ** this.attempts++)
    if (this.retry) clearTimeout(this.retry)
    this.retry = setTimeout(() => this.connect(), delay)
  }

  private putJob(job: Job) {
    const old = this.state.jobs.find((j) => j.id === job.id)
    if (old && old.version > job.version) return
    this.state = {
      ...this.state,
      jobs: old ? this.state.jobs.map((j) => (j.id === job.id ? job : j)) : [job, ...this.state.jobs],
    }
    this.emit()
  }

  async createJob(job: NewJob) {
    const created = await this.api.call<Job>('/api/jobs', { method: 'POST', body: job })
    this.putJob(created)
    return created
  }
  async transition(r: TransitionRequest) {
    const job = await this.api.call<Job>('/api/transitions', { method: 'POST', body: r })
    this.putJob(job)
    return job
  }
  async report(point: TelemetryPoint) {
    await this.api.call('/api/telemetry', { method: 'POST', body: { points: [point], privacyAcknowledged: true } })
  }
  close() {
    this.closed = true
    if (this.retry) clearTimeout(this.retry)
    if (this.ping) clearInterval(this.ping)
    this.socket?.close()
    this.socket = null
    this.connection = 'disconnected'
    this.listeners.clear()
  }
}

export function geolocationProvider(vehicleId: string, driverId: string | null, minIntervalMs = 10_000): TelemetryProvider {
  return {
    id: 'phone',
    label: 'Phone GPS',
    start(onPoints, onError) {
      if (!navigator.geolocation) {
        onError?.(new Error('This device does not provide location services.'))
        return () => undefined
      }
      let lastSent = 0
      const id = navigator.geolocation.watchPosition(
        (pos) => {
          const now = Date.now()
          if (now - lastSent < minIntervalMs) return
          lastSent = now
          const c = pos.coords
          onPoints([{
            vehicleId, driverId, lat: c.latitude, lng: c.longitude,
            speedKmh: c.speed === null || c.speed < 0 ? null : c.speed * 3.6,
            headingDeg: c.heading === null || Number.isNaN(c.heading) ? null : c.heading,
            accuracyM: c.accuracy, recordedAt: new Date(pos.timestamp).toISOString(),
            source: 'phone', provider: 'phone', ended: false,
          }])
        },
        (err) => onError?.(new Error(err.code === err.PERMISSION_DENIED ? 'Location permission was denied.' : 'Could not get a GPS location.')),
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 },
      )
      return () => navigator.geolocation.clearWatch(id)
    },
  }
}

export function currentFix(): Promise<Fix | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 15_000 },
    )
  })
}

/** Persistent queue for driver job updates made while offline. */
export interface QueuedTransition {
  request: TransitionRequest
  scope: string
}

const QUEUE_KEY = 'fleet-manager-transition-queue'
const OUTBOX_MEMORY: QueuedTransition[] = []

function readQueue(): QueuedTransition[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    return raw ? JSON.parse(raw) as QueuedTransition[] : OUTBOX_MEMORY.slice()
  } catch {
    return OUTBOX_MEMORY.slice()
  }
}
function writeQueue(q: QueuedTransition[]) {
  OUTBOX_MEMORY.splice(0, OUTBOX_MEMORY.length, ...q)
  try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)) } catch { /* retain in memory */ }
}

export class TransitionQueue {
  private readonly scope: string
  constructor(scope: string) { this.scope = scope }
  list(): TransitionRequest[] {
    return readQueue().filter((q) => q.scope === this.scope).map((q) => q.request)
  }
  add(request: TransitionRequest) {
    writeQueue([...readQueue(), { request, scope: this.scope }])
  }
  remove(eventId: string) {
    writeQueue(readQueue().filter((q) => !(q.scope === this.scope && q.request.eventId === eventId)))
  }
  /** Send in order. Stop at the first failure so the driver can review rejected changes. */
  async flush(client: LiveClient): Promise<number> {
    let sent = 0
    for (const r of this.list()) {
      await client.transition(r)
      this.remove(r.eventId)
      sent++
    }
    return sent
  }
}

export function makeTransition(
  job: Job, to: Job['status'], location: Fix | null,
  locationSource: TransitionRequest['locationSource'], note: string, now = Date.now(),
): TransitionRequest {
  return {
    eventId: newId(), jobId: job.id, to, expectedVersion: job.version,
    at: new Date(Math.max(now, Date.parse(job.history[job.history.length - 1]?.at ?? job.createdAt))).toISOString(),
    location, locationSource: location ? locationSource : 'unavailable', note,
  }
}
