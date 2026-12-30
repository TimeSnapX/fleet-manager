import type { TelemetryPoint, TelemetryProvider, Job, JobStatus, LiveSnapshot, TransitionRequest, NewJob } from '../domain/live'
import { applyTransition, bearing, createJob, isTerminal } from '../domain/live'

export const DEPOT = { lat: -27.4326, lng: 153.0897 }

export interface DemoPlace {
  name: string
  address: string
  region: string
  lat: number
  lng: number
}

/** Approximate suburb-level destinations for fictional demo deliveries. */
export const DEMO_PLACES: DemoPlace[] = [
  { name: 'Demo Liquor – Chermside', address: 'Chermside QLD', region: 'Brisbane North', lat: -27.3847, lng: 153.0315 },
  { name: 'Demo Bottle Shop – Maroochydore', address: 'Maroochydore QLD', region: 'Sunshine Coast', lat: -26.657, lng: 153.091 },
  { name: 'Demo Liquor – Southport', address: 'Southport QLD', region: 'Gold Coast', lat: -27.967, lng: 153.414 },
  { name: 'Demo Cellars – Banora Point', address: 'Banora Point NSW', region: 'Northern NSW', lat: -28.223, lng: 153.534 },
  { name: 'Demo Liquor – Toowoomba', address: 'Toowoomba QLD', region: 'West', lat: -27.5598, lng: 151.9507 },
  { name: 'Demo Bottle Shop – Ipswich', address: 'Ipswich QLD', region: 'West', lat: -27.614, lng: 152.760 },
  { name: 'Demo Liquor – Loganholme', address: 'Loganholme QLD', region: 'Brisbane South', lat: -27.688, lng: 153.181 },
  { name: 'Demo Cellars – Caboolture', address: 'Caboolture QLD', region: 'Moreton Bay', lat: -27.084, lng: 152.951 },
  { name: 'Demo Liquor – Caloundra', address: 'Caloundra QLD', region: 'Sunshine Coast', lat: -26.805, lng: 153.107 },
  { name: 'Demo Bottle Shop – Dalby', address: 'Dalby QLD', region: 'West', lat: -27.18, lng: 151.263 },
  { name: 'Demo Liquor – Cleveland', address: 'Cleveland QLD', region: 'Brisbane East', lat: -27.526, lng: 153.265 },
  { name: 'Demo Cellars – Nambour', address: 'Nambour QLD', region: 'Sunshine Coast', lat: -26.625, lng: 152.958 },
  { name: 'Demo Liquor – Burleigh Heads', address: 'Burleigh Heads QLD', region: 'Gold Coast', lat: -28.089, lng: 153.45 },
  { name: 'Demo Bottle Shop – Gatton', address: 'Gatton QLD', region: 'West', lat: -27.558, lng: 152.277 },
  { name: 'Demo Liquor – Carindale', address: 'Carindale QLD', region: 'Brisbane East', lat: -27.503, lng: 153.102 },
]

export const demoTruckId = (i: number) => `truck-${String(i + 1).padStart(2, '0')}`
export const demoDriverId = (i: number) => `driver-${String(i + 1).padStart(2, '0')}`

function place(i: number): DemoPlace {
  const p = DEMO_PLACES[i % DEMO_PLACES.length]
  if (!p) throw new Error('No demo place')
  return p
}

/** Truck indices 12, 13 and 14 are off road or parked in the demo. */
const OFF_ROAD = new Set([13, 14])
const STALE = 11
const OFFLINE = 12

/**
 * Deterministic in-browser simulation of 15 trucks.
 * Time is accelerated for demonstrations; every generated position is labelled as simulated.
 */
export class FleetSimulator implements TelemetryProvider {
  readonly id = 'simulator'
  readonly label = 'Demo simulator'
  private state: LiveSnapshot
  private listeners = new Set<(s: LiveSnapshot) => void>()
  private timer: ReturnType<typeof setInterval> | null = null
  private tickCount = 0
  private paused = false
  private readonly clock: () => number
  private progress: number[] = []
  private dwell: number[] = []
  /** Trucks controlled manually by the driver page are not advanced automatically. */
  private manual = new Set<string>()

  constructor(clock: () => number = Date.now) {
    this.clock = clock
    const now = clock()
    const jobs: Job[] = []
    const positions: TelemetryPoint[] = []
    const initial: JobStatus[] = [
      'en_route', 'arrived', 'in_progress', 'en_route', 'assigned', 'complete', 'en_route',
      'partial', 'in_progress', 'failed', 'en_route', 'en_route', 'en_route', 'cancelled', 'assigned',
    ]
    for (let i = 0; i < 15; i++) {
      const p = place(i)
      const status = initial[i] ?? 'assigned'
      let frac = 0.35
      if (status === 'assigned' || status === 'cancelled') frac = 0
      if (['arrived', 'in_progress', 'complete', 'partial'].includes(status)) frac = 1
      this.progress[i] = frac === 0.35 ? 0.2 + ((i * 17) % 55) / 100 : frac
      this.dwell[i] = 0

      const start = now - 50 * 60_000
      let job = createJob(this.newJob(i, 1, p), 'Demo dispatcher', start)
      const path: JobStatus[] = []
      if (status === 'cancelled') path.push('cancelled')
      else if (status === 'failed') path.push('en_route', 'arrived', 'failed')
      else if (status !== 'assigned') {
        const full: JobStatus[] = ['en_route', 'arrived', 'in_progress', 'complete']
        const target = status === 'partial' ? 'complete' : status
        for (const s of full) {
          path.push(s === 'complete' && status === 'partial' ? 'partial' : s)
          if (s === target) break
        }
      }
      path.forEach((to, k) => {
        const at = start + (k + 1) * 10 * 60_000
        const pos = to === 'en_route' ? DEPOT : to === 'cancelled' ? DEPOT : p
        job = applyTransition(job, {
          eventId: `${job.id}-e${k}`, jobId: job.id, to, expectedVersion: job.version,
          at: new Date(at).toISOString(), location: { lat: pos.lat, lng: pos.lng, accuracyM: 10 },
          locationSource: 'simulator',
          note: to === 'partial' ? 'Two pallets refused: damaged cartons' : to === 'failed' ? 'Store closed on arrival' : to === 'cancelled' ? 'Truck off road' : '',
        }, 'Demo driver', at)
      })
      jobs.push(job)

      // Second delivery gives the dispatch board more assigned work.
      const secondIndex = (i + 4) % 15
      const second = createJob(this.newJob(i, 2, place(secondIndex)), 'Demo dispatcher', start)
      if (!OFF_ROAD.has(i)) jobs.push(second)

      const point = this.position(i, p)
      const age = i === STALE ? 4 * 60_000 : i === OFFLINE ? 25 * 60_000 : OFF_ROAD.has(i) ? 3 * 60 * 60_000 : 0
      positions.push({
        vehicleId: demoTruckId(i), driverId: OFF_ROAD.has(i) ? null : demoDriverId(i), ...point,
        speedKmh: status === 'en_route' ? 55 + (i % 5) * 6 : 0,
        headingDeg: bearing(DEPOT, p), accuracyM: 8,
        recordedAt: new Date(now - age).toISOString(), source: 'simulator', provider: this.id,
        ended: OFF_ROAD.has(i),
      })
    }
    this.state = { revision: 1, positions, jobs }
  }

  private newJob(i: number, n: number, p: DemoPlace): NewJob {
    return {
      id: `demo-job-${i + 1}-${n}`,
      reference: `DEMO-${String(1000 + (i + 1) * 10 + n)}`,
      customer: p.name, address: p.address, destination: { lat: p.lat, lng: p.lng },
      vehicleId: demoTruckId(i), driverId: demoDriverId(i), assignmentId: null,
      pallets: 2 + ((i + n) % 7), deliveryWindow: n === 1 ? '07:00–12:00' : '12:00–17:00',
      location: { ...DEPOT, accuracyM: 10 }, locationSource: 'simulator',
    }
  }

  private routeStart(i: number, job?: Job): { lat: number; lng: number } {
    if (!job || job.id.endsWith('-1') || !job.id.startsWith('demo-job-')) return DEPOT
    const n = Number(job.id.split('-').pop())
    return n <= 1 ? DEPOT : place(i + (n - 2) * 4)
  }

  private currentJob(i: number): Job | undefined {
    const vid = demoTruckId(i)
    return this.state?.jobs.find((j) => j.vehicleId === vid && !isTerminal(j.status))
  }

  private position(i: number, target?: { lat: number; lng: number }): { lat: number; lng: number } {
    const job = this.currentJob(i)
    const p = target ?? job?.destination ?? place(i)
    const from = this.routeStart(i, job)
    const f = this.progress[i] ?? 0
    if (OFF_ROAD.has(i)) return { lat: DEPOT.lat + (i - 13) * 0.002, lng: DEPOT.lng + (i - 13) * 0.002 }
    return { lat: from.lat + (p.lat - from.lat) * f, lng: from.lng + (p.lng - from.lng) * f }
  }

  snapshot(): LiveSnapshot { return this.state }
  isPaused(): boolean { return this.paused }

  setPaused(paused: boolean): void {
    this.paused = paused
    this.publish()
  }

  setManual(vehicleId: string, manual: boolean): void {
    if (manual) this.manual.add(vehicleId)
    else this.manual.delete(vehicleId)
  }

  subscribe(listener: (s: LiveSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.state)
    this.ensureTimer()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size && this.timer) {
        clearInterval(this.timer)
        this.timer = null
      }
    }
  }

  start(onPoints: (points: TelemetryPoint[]) => void): () => void {
    return this.subscribe((s) => onPoints(s.positions))
  }

  private ensureTimer() {
    if (!this.timer) this.timer = setInterval(() => this.tick(), 2000)
  }

  private publish() {
    this.state = { ...this.state, revision: this.state.revision + 1 }
    for (const l of this.listeners) l(this.state)
  }

  tick(): void {
    if (this.paused) return
    this.tickCount++
    const now = this.clock()
    const positions = [...this.state.positions]
    for (let i = 0; i < 15; i++) {
      if (i === STALE || i === OFFLINE || OFF_ROAD.has(i)) continue
      const vid = demoTruckId(i)
      const job = this.currentJob(i)
      let moving = false
      if (job && !this.manual.has(vid)) {
        if (job.status === 'en_route') {
          this.progress[i] = Math.min(1, (this.progress[i] ?? 0) + 0.012)
          moving = true
          if ((this.progress[i] ?? 0) >= 1) this.advance(job, 'arrived', i, now)
        } else {
          this.dwell[i] = (this.dwell[i] ?? 0) + 1
          if ((this.dwell[i] ?? 0) >= 6) {
            this.dwell[i] = 0
            const next: Partial<Record<JobStatus, JobStatus>> = {
              assigned: 'en_route', arrived: 'in_progress', in_progress: 'complete',
            }
            const to = next[job.status]
            if (to === 'en_route') this.progress[i] = 0
            if (to) this.advance(job, to, i, now)
          }
        }
      }
      // Once a truck finishes its deliveries, give it a new cycle of demo work.
      if (!this.currentJob(i) && !this.manual.has(vid)) this.addCycle(i, now)
      const current = this.currentJob(i)
      const target = current?.destination ?? place(i)
      const from = this.routeStart(i, current)
      const pos = this.position(i, target)
      const idx = positions.findIndex((p) => p.vehicleId === vid)
      positions[idx] = {
        vehicleId: vid, driverId: current?.driverId ?? demoDriverId(i), ...pos,
        speedKmh: moving ? 48 + ((this.tickCount * 7 + i * 3) % 35) : 0,
        headingDeg: bearing(from, target), accuracyM: 8,
        recordedAt: new Date(now).toISOString(), source: 'simulator', provider: this.id, ended: false,
      }
    }
    this.state = { ...this.state, positions }
    this.publish()
  }

  private advance(job: Job, to: JobStatus, i: number, now: number): void {
    if (to === 'arrived') this.progress[i] = 1
    const pos = to === 'en_route'
      ? this.routeStart(i, job)
      : to === 'cancelled' ? this.position(i) : job.destination
    const at = Math.max(now, Date.parse(job.history[job.history.length - 1]?.at ?? job.createdAt))
    const next = applyTransition(job, {
      eventId: `${job.id}-${job.version + 1}`, jobId: job.id, to, expectedVersion: job.version,
      at: new Date(at).toISOString(), location: { lat: pos.lat, lng: pos.lng, accuracyM: 8 },
      locationSource: 'simulator', note: '',
    }, 'Demo driver', at)
    this.replaceJob(next)
  }

  private addCycle(i: number, now: number) {
    const vid = demoTruckId(i)
    const mine = this.state.jobs.filter((j) => j.vehicleId === vid)
    const n = mine.length + 1
    // Keep demo history bounded.
    const p = place(i + (n - 1) * 4)
    const cycle = ((n - 1) % 20) + 1
    const input = this.newJob(i, cycle, p)
    if (this.state.jobs.some((j) => j.id === input.id)) {
      const oldest = this.state.jobs.find((j) => j.vehicleId === vid && isTerminal(j.status))
      this.state = { ...this.state, jobs: this.state.jobs.filter((j) => j !== oldest) }
    }
    const unique = this.state.jobs.some((j) => j.id === input.id)
      ? { ...input, id: `demo-job-${i + 1}-${this.state.revision}-x` }
      : input
    // If this id already existed, use a fresh unique id.
    this.state = { ...this.state, jobs: [...this.state.jobs, createJob(unique, 'Demo dispatcher', now)] }
    this.progress[i] = 0
    this.dwell[i] = 0
  }

  private replaceJob(job: Job) {
    this.state = { ...this.state, jobs: this.state.jobs.map((j) => (j.id === job.id ? job : j)) }
  }

  createJob(input: NewJob, actor = 'Demo dispatcher'): Job {
    if (this.state.jobs.some((j) => j.id === input.id)) throw new Error('Job already exists.')
    const job = createJob(input, actor, this.clock())
    this.state = { ...this.state, jobs: [...this.state.jobs, job] }
    this.publish()
    return job
  }

  transition(input: TransitionRequest, actor = 'Demo user'): Job {
    const job = this.state.jobs.find((j) => j.id === input.jobId)
    if (!job) throw new Error('Job not found.')
    const next = applyTransition(job, input, actor, this.clock())
    this.replaceJob(next)
    const i = Array.from({ length: 15 }, (_, k) => k).find((k) => demoTruckId(k) === job.vehicleId)
    if (i !== undefined) {
      this.manual.add(job.vehicleId)
      if (input.to === 'en_route') this.progress[i] = 0
      if (input.to === 'arrived' || input.to === 'in_progress') this.progress[i] = 1
      this.dwell[i] = 0
    }
    this.publish()
    return next
  }

  /** Resume automatic progress for manually controlled trucks. */
  resumeAll(): void {
    this.manual.clear()
  }
}
