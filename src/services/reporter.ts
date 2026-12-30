import type { TelemetryPoint } from '../domain/live'
import { geolocationProvider } from './live'
import type { LiveClient } from './live'

export interface ReporterState {
  active: boolean
  vehicleId: string
  driverId: string | null
  last: TelemetryPoint | null
  sent: number
  failed: number
  error: string | null
}

/** Keeps phone reporting active while the driver moves between pages in the app. */
class Reporter {
  private state: ReporterState = { active: false, vehicleId: '', driverId: null, last: null, sent: 0, failed: 0, error: null }
  private listeners = new Set<() => void>()
  private stopWatch: (() => void) | null = null
  private client: LiveClient | null = null
  private wakeLock: WakeLockSentinel | null = null

  get = () => this.state
  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l) } }
  private set(patch: Partial<ReporterState>) {
    this.state = { ...this.state, ...patch }
    for (const l of this.listeners) l()
  }

  start(client: LiveClient, vehicleId: string, driverId: string | null) {
    this.cleanup()
    this.client = client
    this.set({ active: true, vehicleId, driverId, last: null, sent: 0, failed: 0, error: null })
    this.stopWatch = geolocationProvider(vehicleId, driverId).start(
      (points) => {
        for (const p of points) {
          this.set({ last: p })
          client.report(p).then(
            () => this.set({ sent: this.state.sent + 1, error: null }),
            (e: unknown) => this.set({ failed: this.state.failed + 1, error: e instanceof Error ? e.message : String(e) }),
          )
        }
      },
      (e) => this.set({ error: e.message }),
    )
    void this.lock()
  }

  private async lock() {
    try {
      if ('wakeLock' in navigator) this.wakeLock = await navigator.wakeLock.request('screen')
    } catch { /* wake lock is optional */ }
  }

  private cleanup() {
    this.stopWatch?.()
    this.stopWatch = null
    void this.wakeLock?.release().catch(() => undefined)
    this.wakeLock = null
  }

  async stop() {
    this.cleanup()
    const { last, failed, sent } = this.state
    const client = this.client
    this.set({ active: false })
    if (client && last) {
      try {
        await client.report({ ...last, speedKmh: 0, recordedAt: new Date().toISOString(), ended: true })
      } catch (e) {
        this.set({ error: 'Tracking stopped on this phone, but the server was not notified: ' + (e instanceof Error ? e.message : String(e)), failed: failed + 1, sent })
      }
    }
    this.client = null
  }
}

export const reporter = new Reporter()
