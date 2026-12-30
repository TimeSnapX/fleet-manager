import { DurableObject } from 'cloudflare:workers'
import {
  LiveError, applyTransition, createJob, isNewerPosition, isRecord, parseNewJob, parseTransition,
} from '../src/domain/live'
import type { Job, LiveSnapshot, TelemetryPoint } from '../src/domain/live'
import { STORES } from '../src/domain/types'
import type { BaseEntity, StoreName } from '../src/domain/types'
import { authenticate } from './auth'
import type { Principal } from './auth'
import { telemetryAdapter } from './telemetry'

export interface Env {
  DB: D1Database
  DEPOTS: DurableObjectNamespace<DepotHub>
  AUTH_TOKENS?: string
  ALLOWED_ORIGINS?: string
  LOCATION_RETENTION_DAYS?: string
}

function origins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)
}

function withCors(response: Response, origin: string | null, env: Env): Response {
  if (response.status === 101) return response
  const out = new Response(response.body, response)
  out.headers.set('Vary', 'Origin')
  out.headers.set('Cache-Control', 'no-store')
  out.headers.set('X-Content-Type-Options', 'nosniff')
  if (origin && origins(env).includes(origin)) {
    out.headers.set('Access-Control-Allow-Origin', origin)
    out.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    out.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  }
  return out
}

function errorResponse(e: unknown): Response {
  if (e instanceof LiveError) return Response.json({ error: e.message }, { status: e.status })
  console.error('Fleet API error', e)
  return Response.json({ error: 'Internal server error' }, { status: 500 })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    const origin = request.headers.get('Origin')
    try {
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return withCors(Response.json({ ok: true, service: 'fleet-manager' }), origin, env)
      }
      if (!url.pathname.startsWith('/api/')) throw new LiveError('Not found', 404)
      if (origin && origin !== url.origin && !origins(env).includes(origin)) throw new LiveError('Origin not allowed', 403)
      if (request.method === 'OPTIONS') return withCors(new Response(null, { status: 204 }), origin, env)
      const principal = await authenticate(request, env.AUTH_TOKENS)
      const headers = new Headers(request.headers)
      headers.delete('X-Fleet-Principal')
      headers.set('X-Fleet-Principal', encodeURIComponent(JSON.stringify(principal)))
      const forwarded = new Request(request, { headers })
      const stub = env.DEPOTS.getByName(principal.depot)
      return withCors(await stub.fetch(forwarded), origin, env)
    } catch (e) {
      return withCors(errorResponse(e), origin, env)
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    const days = Number(env.LOCATION_RETENTION_DAYS ?? '30')
    const cutoff = new Date(Date.now() - (Number.isFinite(days) && days > 0 ? days : 30) * 86400_000).toISOString()
    await env.DB.batch([
      env.DB.prepare('DELETE FROM position_history WHERE recorded_at < ?').bind(cutoff),
      env.DB.prepare('DELETE FROM positions WHERE recorded_at < ?').bind(cutoff),
    ])
  },
}

function visibleJob(p: Principal, j: Job): boolean {
  return p.role === 'manager' || (p.role === 'driver' && j.driverId === p.driverId && j.vehicleId === p.vehicleId)
}
function visiblePosition(p: Principal, t: TelemetryPoint): boolean {
  return p.role === 'manager' || (p.role === 'driver' && t.vehicleId === p.vehicleId && t.driverId === p.driverId)
}

async function body(request: Request): Promise<unknown> {
  const text = await request.text()
  if (text.length > 512_000) throw new LiveError('Request body is too large.', 413)
  try { return JSON.parse(text) as unknown } catch { throw new LiveError('Invalid JSON.') }
}

/** One depot is a small coordination unit (about 15 trucks), so one hub serialises its writes. */
export class DepotHub extends DurableObject<Env> {
  private queue: Promise<unknown> = Promise.resolve()

  override async fetch(request: Request): Promise<Response> {
    const raw = request.headers.get('X-Fleet-Principal')
    if (!raw) return Response.json({ error: 'Authentication required.' }, { status: 401 })
    const principal = JSON.parse(decodeURIComponent(raw)) as Principal
    const run = this.queue.then(() => this.handle(request, principal))
    this.queue = run.catch(() => undefined)
    try {
      return await run
    } catch (e) {
      return errorResponse(e)
    }
  }

  private async snapshot(p: Principal): Promise<LiveSnapshot> {
    const [jobs, positions, rev] = await Promise.all([
      this.env.DB.prepare('SELECT data FROM jobs WHERE depot = ? ORDER BY updated_at DESC LIMIT 1000').bind(p.depot).all<{ data: string }>(),
      this.env.DB.prepare('SELECT data FROM positions WHERE depot = ?').bind(p.depot).all<{ data: string }>(),
      this.env.DB.prepare('SELECT revision FROM depot_revisions WHERE depot = ?').bind(p.depot).first<{ revision: number }>(),
    ])
    return {
      revision: rev?.revision ?? 0,
      jobs: jobs.results.map((r) => JSON.parse(r.data) as Job).filter((j) => visibleJob(p, j)),
      positions: positions.results.map((r) => JSON.parse(r.data) as TelemetryPoint).filter((t) => visiblePosition(p, t)),
    }
  }

  private revisionStatements(depot: string): D1PreparedStatement[] {
    return [
      this.env.DB.prepare('INSERT INTO depot_revisions (depot, revision) VALUES (?, 1) ON CONFLICT(depot) DO UPDATE SET revision = revision + 1').bind(depot),
    ]
  }

  private async revision(depot: string): Promise<number> {
    const r = await this.env.DB.prepare('SELECT revision FROM depot_revisions WHERE depot = ?').bind(depot).first<{ revision: number }>()
    return r?.revision ?? 0
  }

  private broadcast(build: (p: Principal) => unknown | null): void {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const p = ws.deserializeAttachment() as Principal | null
        if (!p) continue
        const message = build(p)
        if (message !== null) ws.send(JSON.stringify(message))
      } catch {
        try { ws.close(1011, 'Delivery failed') } catch { /* already closed */ }
      }
    }
  }

  private async handle(request: Request, p: Principal): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname
    const method = request.method
    const db = this.env.DB
    const depot = p.depot

    if (path === '/api/session' && method === 'GET') return Response.json(p)

    if (path === '/api/live' && method === 'GET') {
      if (p.role === 'telematics') throw new LiveError('Forbidden', 403)
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') throw new LiveError('WebSocket upgrade required.', 426)
      const pair = new WebSocketPair()
      const client = pair[0]
      const server = pair[1]
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment(p)
      server.send(JSON.stringify({ type: 'snapshot', data: await this.snapshot(p) }))
      return new Response(null, { status: 101, webSocket: client, headers: { 'Sec-WebSocket-Protocol': 'fleet-manager' } })
    }

    if (path === '/api/snapshot' && method === 'GET') {
      if (p.role === 'telematics') throw new LiveError('Forbidden', 403)
      return Response.json(await this.snapshot(p))
    }

    if (path === '/api/telemetry' && method === 'POST') {
      const input = await body(request)
      if (!isRecord(input)) throw new LiveError('Invalid telemetry request.')
      const provider = p.role === 'telematics' ? p.provider ?? '' : p.role
      const points = telemetryAdapter(provider).normalise(input.points)
      if (p.role === 'driver' && input.privacyAcknowledged !== true) {
        throw new LiveError('Driver must acknowledge the tracking notice.', 403)
      }
      const now = Date.now()
      const accepted: TelemetryPoint[] = []
      const statements: D1PreparedStatement[] = []
      const seen = new Map<string, TelemetryPoint | undefined>()

      for (const raw of points) {
        const at = Date.parse(raw.recordedAt)
        if (at > now + 5 * 60_000) throw new LiveError('Telemetry time is in the future.')
        let point = raw
        if (p.role === 'driver') {
          if (raw.vehicleId !== p.vehicleId || (raw.driverId !== null && raw.driverId !== p.driverId)) {
            throw new LiveError('Driver cannot report for another truck or driver.', 403)
          }
          point = { ...raw, driverId: p.driverId ?? null, source: 'phone', provider: 'phone' }
        } else if (p.role === 'telematics') {
          point = { ...raw, source: 'telematics', provider: p.provider ?? 'telematics' }
        }
        if (point.source === 'simulator') throw new LiveError('Simulated positions cannot be sent to the shared backend.')

        if (!seen.has(point.vehicleId)) {
          const row = await db.prepare('SELECT data FROM positions WHERE depot = ? AND vehicle_id = ?').bind(depot, point.vehicleId).first<{ data: string }>()
          seen.set(point.vehicleId, row ? JSON.parse(row.data) as TelemetryPoint : undefined)
        }
        const previous = seen.get(point.vehicleId)
        if (!isNewerPosition(point, previous)) continue
        seen.set(point.vehicleId, point)
        accepted.push(point)
        const json = JSON.stringify(point)
        statements.push(db.prepare(
          'INSERT INTO positions (depot, vehicle_id, data, recorded_at) VALUES (?, ?, ?, ?) ON CONFLICT(depot, vehicle_id) DO UPDATE SET data = excluded.data, recorded_at = excluded.recorded_at',
        ).bind(depot, point.vehicleId, json, point.recordedAt))
        // Live updates go to everyone immediately; store a reduced history of about one point per minute.
        if (!previous || point.ended || Math.floor(Date.parse(previous.recordedAt) / 60_000) !== Math.floor(at / 60_000)) {
          statements.push(db.prepare('INSERT INTO position_history (depot, vehicle_id, recorded_at, data) VALUES (?, ?, ?, ?)')
            .bind(depot, point.vehicleId, point.recordedAt, json))
        }
      }
      if (statements.length) {
        await db.batch([...statements, ...this.revisionStatements(depot)])
        const revision = await this.revision(depot)
        this.broadcast((viewer) => {
          const positions = accepted.filter((t) => visiblePosition(viewer, t))
          return positions.length ? { type: 'positions', positions, revision } : null
        })
      }
      return Response.json({ accepted: accepted.length, ignored: points.length - accepted.length })
    }

    if (path === '/api/history' && method === 'GET') {
      if (p.role !== 'manager') throw new LiveError('Forbidden', 403)
      const vehicle = url.searchParams.get('vehicle') ?? ''
      const rows = await db.prepare('SELECT data FROM position_history WHERE depot = ? AND vehicle_id = ? ORDER BY recorded_at DESC LIMIT 200')
        .bind(depot, vehicle).all<{ data: string }>()
      return Response.json(rows.results.map((r) => JSON.parse(r.data) as TelemetryPoint))
    }

    if (path === '/api/jobs' && method === 'POST') {
      if (p.role !== 'manager') throw new LiveError('Only a manager can create jobs.', 403)
      const input = parseNewJob(await body(request))
      const existing = await db.prepare('SELECT id FROM jobs WHERE depot = ? AND id = ?').bind(depot, input.id).first()
      if (existing) throw new LiveError('Job already exists.', 409)
      const job = createJob(input, p.name, Date.now())
      await this.saveJob(p, job)
      return Response.json(job, { status: 201 })
    }

    if (path === '/api/transitions' && method === 'POST') {
      if (p.role === 'telematics') throw new LiveError('Forbidden', 403)
      const input = parseTransition(await body(request))
      const row = await db.prepare('SELECT data FROM jobs WHERE depot = ? AND id = ?').bind(depot, input.jobId).first<{ data: string }>()
      if (!row) throw new LiveError('Job not found.', 404)
      const job = JSON.parse(row.data) as Job
      if (!visibleJob(p, job)) throw new LiveError('This job is not assigned to you.', 403)
      if (p.role === 'driver' && input.locationSource === 'simulator') throw new LiveError('Drivers cannot send simulated locations.')
      const next = applyTransition(job, input, p.name, Date.now())
      if (next !== job) await this.saveJob(p, next)
      return Response.json(next)
    }

    if (path === '/api/registry' && method === 'GET') {
      if (p.role === 'telematics') throw new LiveError('Forbidden', 403)
      const rows = await db.prepare('SELECT store, id, revision, data FROM registry WHERE depot = ? ORDER BY store, id')
        .bind(depot).all<{ store: StoreName; id: string; revision: number; data: string }>()
      const records = rows.results
        .filter((r) => {
          if (p.role === 'manager') return true
          if (r.store === 'vehicles') return r.id === p.vehicleId
          if (r.store === 'drivers' || r.store === 'assignments' || r.store === 'fatigueEntries') {
            const d = JSON.parse(r.data) as Record<string, unknown>
            return r.store === 'drivers' ? r.id === p.driverId : d.driverId === p.driverId
          }
          return false
        })
        .map((r) => ({ store: r.store, id: r.id, revision: r.revision, record: JSON.parse(r.data) as BaseEntity }))
      return Response.json({ revision: await this.revision(depot), records })
    }

    if (path === '/api/registry' && method === 'POST') {
      if (p.role !== 'manager') throw new LiveError('Only a manager can change the fleet register.', 403)
      const input = await body(request)
      if (!isRecord(input) || !Array.isArray(input.writes) || input.writes.length > 200) throw new LiveError('Invalid register update.')
      const revision = (await this.revision(depot)) + 1
      const statements: D1PreparedStatement[] = []
      const keys = new Set<string>()
      for (const w of input.writes) {
        if (!isRecord(w) || !STORES.includes(w.store as StoreName) || !isRecord(w.record)) throw new LiveError('Invalid register record.')
        const store = w.store as StoreName
        const record = w.record
        if (typeof record.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(record.id)) throw new LiveError('Invalid record id.')
        if (record.demo === true) throw new LiveError('Demo records cannot be uploaded to the shared backend.')
        const key = store + ':' + record.id
        if (keys.has(key)) throw new LiveError('Duplicate record in register update.')
        keys.add(key)
        const current = await db.prepare('SELECT revision FROM registry WHERE depot = ? AND store = ? AND id = ?')
          .bind(depot, store, record.id).first<{ revision: number }>()
        const base = w.baseRevision ?? null
        if ((current?.revision ?? null) !== base) {
          throw new LiveError(`Conflict on ${store} ${record.id}. Download the latest register before uploading.`, 409)
        }
        const saved = { ...record, depotId: depot }
        statements.push(db.prepare(
          'INSERT INTO registry (depot, store, id, revision, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(depot, store, id) DO UPDATE SET revision = excluded.revision, data = excluded.data',
        ).bind(depot, store, record.id, revision, JSON.stringify(saved)))
      }
      if (statements.length) {
        await db.batch([...statements, ...this.revisionStatements(depot)])
        const currentRevision = await this.revision(depot)
        this.broadcast((viewer) => viewer.role === 'manager' ? { type: 'registry', revision: currentRevision } : null)
      }
      return Response.json({ saved: statements.length, revision })
    }

    throw new LiveError('Not found', 404)
  }

  private async saveJob(p: Principal, job: Job): Promise<void> {
    await this.env.DB.batch([
      this.env.DB.prepare(
        'INSERT INTO jobs (depot, id, vehicle_id, driver_id, status, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(depot, id) DO UPDATE SET vehicle_id = excluded.vehicle_id, driver_id = excluded.driver_id, status = excluded.status, data = excluded.data, updated_at = excluded.updated_at',
      ).bind(p.depot, job.id, job.vehicleId, job.driverId, job.status, JSON.stringify(job), new Date().toISOString()),
      ...this.revisionStatements(p.depot),
    ])
    const revision = await this.revision(p.depot)
    this.broadcast((viewer) => visibleJob(viewer, job) ? { type: 'job', job, revision } : null)
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === 'ping') ws.send(JSON.stringify({ type: 'pong' }))
    // All writes use authenticated HTTP requests so they receive explicit validation errors.
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, 'Closed') } catch { /* already closed */ }
  }
}
