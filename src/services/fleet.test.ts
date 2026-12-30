import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { createDemoData } from '../services/seed'
import { FleetSimulator } from '../services/simulator'
import { FleetService } from '../services/fleet'
import { IndexedDbStorage, MemoryStorage } from '../services/storage'
import { STORES } from '../domain/types'
import type { BaseEntity, Draft, FatigueEntry } from '../domain/types'
import {
  allAlerts, checkAssignment, dateState, fuelStats, licenceCovers, palletBalance, PRESTART_ITEMS, validateRecord,
} from '../domain/operations'
import { assessFatigue } from '../domain/fatigue'
import { applyTransition, createJob, freshness, parseTelemetry } from '../domain/live'
import type { JobStatus, TransitionRequest } from '../domain/live'
import { addDays } from '../domain/time'

const NOW = Date.parse('2026-12-30T06:00:00Z')
const H = 3600_000

async function setup() {
  const storage = new MemoryStorage()
  await storage.replaceAll(createDemoData(NOW))
  let t = NOW
  const service = new FleetService(storage, { demo: true, clock: () => t })
  return { storage, service, tick: (ms = 60_000) => { t += ms } }
}

describe('demo data', () => {
  it('contains 15 trucks, trailers and a driver pool, all labelled demo', () => {
    const d = createDemoData(NOW)
    expect(d.vehicles.filter((v) => v.kind !== 'trailer')).toHaveLength(15)
    expect(d.vehicles.filter((v) => v.kind === 'trailer').length).toBeGreaterThan(0)
    expect(d.drivers.length).toBeGreaterThanOrEqual(15)
    for (const s of STORES) for (const r of d[s]) expect(r.demo).toBe(true)
  })

  it('has valid records', () => {
    const d = createDemoData(NOW)
    for (const s of STORES) {
      if (s === 'assignments') continue
      for (const r of d[s]) expect(() => validateRecord(s, r as never, d, NOW), s + ' ' + r.id).not.toThrow()
    }
  })

  it('raises licence, off-road, maintenance and fatigue alerts', () => {
    const a = allAlerts(createDemoData(NOW), NOW)
    for (const c of ['vehicle', 'driver', 'maintenance', 'defect', 'fatigue']) {
      expect(a.some((x) => x.category === c), c).toBe(true)
    }
    expect(a.filter((x) => x.title === 'Off road')).toHaveLength(2)
  })

  it('provides fatigue warnings and some satisfactory drivers', () => {
    const d = createDemoData(NOW)
    expect(assessFatigue('driver-07', d.fatigueEntries, NOW).level).toBe('breach')
    expect(assessFatigue('driver-03', d.fatigueEntries, NOW).level).toBe('warning')
    const ok = assessFatigue('driver-01', d.fatigueEntries, NOW)
    expect(ok.messages).toEqual([])
    expect(ok.level).toBe('ok')
  })
})

describe('storage', () => {
  it('persists records, records outbox changes and detects conflicts', async () => {
    const db = new IndexedDbStorage('test-fleet-' + Math.random())
    expect(await db.isInitialised()).toBe(false)
    const seed = createDemoData(NOW)
    await db.replaceAll(seed)
    const s = new FleetService(db, { demo: true, clock: () => NOW })
    const v = await s.create('vehicles', {
      ...strip(seed.vehicles[0]!), fleetNo: 'T99', registration: 'NEW99',
    })
    const saved = await s.update('vehicles', v.id, { make: 'Updated' }, v.version)
    expect(saved.version).toBe(2)
    await expect(s.update('vehicles', v.id, { make: 'Stale' }, v.version)).rejects.toThrow(/changed/)
    expect((await db.get('vehicles', v.id))?.make).toBe('Updated')
    const pending = await db.pendingChanges()
    expect(pending.some((c) => c.recordId === v.id && c.operation === 'update')).toBe(true)
    await db.acknowledgeChanges(pending.map((c) => c.id))
    expect(await db.pendingChanges()).toHaveLength(0)
    await s.archive('vehicles', v.id)
    expect(await db.get('vehicles', v.id)).toBeUndefined()
    db.close()
  })

  it('exports and restores a backup', async () => {
    const { service } = await setup()
    const backup = await service.exportBackup()
    await service.restoreBackup(backup)
    expect((await service.storage.snapshot()).vehicles).toHaveLength(21)
    await expect(service.restoreBackup('{"app":"other"}')).rejects.toThrow()
  })
})

function strip<T extends { id: string }>(r: T): Draft<T & BaseEntity> {
  const o = { ...r } as Record<string, unknown>
  for (const k of ['id', 'organisationId', 'depotId', 'createdAt', 'updatedAt', 'version', 'deletedAt', 'demo']) delete o[k]
  return o as unknown as Draft<T & BaseEntity>
}

describe('vehicles, drivers and runs', () => {
  it('rejects duplicate registrations and linked-record removal', async () => {
    const { service, storage } = await setup()
    const d = await storage.snapshot()
    await expect(service.create('vehicles', { ...strip(d.vehicles[0]!), fleetNo: 'T90' } as never)).rejects.toThrow(/registration/)
    await expect(service.archive('drivers', 'driver-01')).rejects.toThrow(/linked/)
  })

  it('classifies due dates', () => {
    expect(dateState('2026-12-29', '2026-12-30')).toBe('overdue')
    expect(dateState('2026-12-30', '2026-12-30')).toBe('soon')
    expect(dateState('2027-01-29', '2026-12-30')).toBe('soon')
    expect(dateState('2027-01-30', '2026-12-30')).toBe('ok')
    expect(dateState(null, '2026-12-30')).toBe('none')
  })

  it('checks licence hierarchy and assignment conflicts', async () => {
    expect(licenceCovers('MC', 'HR')).toBe(true)
    expect(licenceCovers('HR', 'HC')).toBe(false)
    const { storage } = await setup()
    const d = await storage.snapshot()
    const a = d.assignments.find((x) => x.vehicleId === 'truck-01')!
    const tomorrow = addDays('2026-12-30', 1)
    const base = { ...a, date: tomorrow }
    expect(checkAssignment(base, d, NOW).errors).toEqual([])
    expect(checkAssignment({ ...base, vehicleId: 'truck-03', trailerId: 'trailer-1' }, d, NOW).errors.join(' ')).toMatch(/requires HC/)
    expect(checkAssignment({ ...base, vehicleId: 'truck-14' }, d, NOW).errors.join(' ')).toMatch(/off road/)
    expect(checkAssignment(a, d, NOW).errors.join(' ')).toMatch(/already assigned/)
  })
})

describe('workflow', () => {
  it('turns a failed pre-start into a defect and requires repair before sign-off', async () => {
    const { service, storage } = await setup()
    const items = PRESTART_ITEMS.map((i) => ({ ...i, result: (i.key === 'brakes' ? 'fail' : 'pass') as 'pass' | 'fail' }))
    const c = await service.submitPreStart({
      vehicleId: 'truck-01', trailerId: null, driverId: 'driver-01', odometerKm: 70000,
      items, failures: { brakes: { severity: 'critical', description: 'Brake warning light' } }, notes: '',
    })
    let d = await storage.snapshot()
    const defect = d.defects.find((x) => x.preStartId === c.id)!
    expect(d.vehicles.find((v) => v.id === 'truck-01')!.status).toBe('off_road')
    await expect(service.progressDefect(defect.id, 'signoff', { by: 'Manager', note: '' })).rejects.toThrow()
    await service.progressDefect(defect.id, 'start', { by: 'Mechanic', note: '' })
    await service.progressDefect(defect.id, 'repair', { by: 'Mechanic', note: 'Replaced sensor', cost: 250 })
    await service.progressDefect(defect.id, 'reject', { by: 'Manager', note: 'Retest' })
    await service.progressDefect(defect.id, 'repair', { by: 'Mechanic', note: 'Retested', cost: 250 })
    await service.progressDefect(defect.id, 'signoff', { by: 'Manager', note: 'OK' })
    d = await storage.snapshot()
    expect(d.vehicles.find((v) => v.id === 'truck-01')!.status).toBe('active')
    expect(d.defects.find((x) => x.id === defect.id)!.status).toBe('closed')
    expect(d.serviceRecords.some((r) => r.defectId === defect.id && r.labourCost === 250)).toBe(true)
  })

  it('updates the next service after a scheduled service', async () => {
    const { service, storage } = await setup()
    await service.create('serviceRecords', {
      vehicleId: 'truck-02', type: 'scheduled', date: '2026-12-30', odometerKm: 82000,
      description: 'Service', workshop: 'Depot', partsCost: 100, labourCost: 100,
      nextDueDate: '2027-03-30', nextDueKm: 97000, defectId: null,
    })
    const v = (await storage.snapshot()).vehicles.find((x) => x.id === 'truck-02')!
    expect(v.nextServiceDate).toBe('2027-03-30')
    expect(v.nextServiceKm).toBe(97000)
    expect(v.odometerKm).toBe(82000)
  })

  it('calculates fuel use between full tanks and excludes AdBlue', () => {
    const d = createDemoData(NOW)
    const base = d.fuelEntries[0]!
    const mk = (id: string, odometerKm: number, litres: number, fullTank: boolean, fuelType: 'diesel' | 'adblue' = 'diesel') =>
      ({ ...base, id, vehicleId: 'x', odometerKm, litres, fullTank, fuelType, cost: litres * 2 })
    const s = fuelStats('x', [
      mk('1', 1000, 100, true), mk('2', 1200, 50, false), mk('3', 1500, 100, true), mk('4', 1600, 20, false, 'adblue'),
    ])
    expect(s.litresPer100Km).toBe(30)
    expect(s.fuelCost).toBe(540)
  })

  it('keeps unconfirmed pallet transfers off the confirmed balance and prevents negative balances', async () => {
    const { service, storage } = await setup()
    let d = await storage.snapshot()
    const a = d.palletAccounts[0]!
    const before = palletBalance(a, d.palletMovements).balance
    const m = await service.create('palletMovements', {
      accountId: a.id, date: '2026-12-30', type: 'transferred', quantity: 5, counterparty: 'Store',
      vehicleId: null, docket: '', confirmed: false, notes: '',
    })
    d = await storage.snapshot()
    expect(palletBalance(a, d.palletMovements).balance).toBe(before)
    await service.update('palletMovements', m.id, { confirmed: true, docket: 'D1' })
    d = await storage.snapshot()
    expect(palletBalance(a, d.palletMovements).balance).toBe(before - 5)
    await expect(service.create('palletMovements', {
      accountId: a.id, date: '2026-12-30', type: 'transferred', quantity: 100000, counterparty: 'Store',
      vehicleId: null, docket: 'D2', confirmed: true, notes: '',
    })).rejects.toThrow(/Not enough/)
  })

  it('switches duty and rejects overlapping fatigue entries', async () => {
    const { service, storage, tick } = await setup()
    await service.switchDuty('driver-01', 'rest')
    tick()
    const d = await storage.snapshot()
    expect(assessFatigue('driver-01', d.fatigueEntries, NOW + 60_000).current?.kind).toBe('rest')
    const overlap: Draft<FatigueEntry> = {
      driverId: 'driver-01', kind: 'work', start: new Date(NOW - H).toISOString(), end: new Date(NOW).toISOString(), notes: '',
    }
    await expect(service.create('fatigueEntries', overlap)).rejects.toThrow(/overlaps/)
  })
})

describe('live tracking and jobs', () => {
  const sim = new FleetSimulator(() => NOW)
  const initial = sim.snapshot().jobs[0]!

  it('validates transitions and retains timestamps and locations', () => {
    const job = createJob({ ...initial, id: 'j1', location: null, locationSource: 'unavailable' }, 'Manager', NOW)
    const tr = (to: JobStatus, version: number): TransitionRequest => ({
      eventId: 'e' + version + '-' + to, jobId: job.id, to, expectedVersion: version, at: new Date(NOW).toISOString(),
      location: { lat: -27.4, lng: 153.1, accuracyM: 5 }, locationSource: 'phone', note: '',
    })
    expect(() => applyTransition(job, tr('complete', 1), 'Driver', NOW)).toThrow(/Cannot change/)
    const next = applyTransition(job, tr('en_route', 1), 'Driver', NOW)
    expect(next.history).toHaveLength(2)
    expect(next.history[1]!.location?.lat).toBe(-27.4)
    expect(applyTransition(next, tr('en_route', 1), 'Driver', NOW)).toBe(next)
    expect(() => applyTransition(next, tr('arrived', 1), 'Driver', NOW)).toThrow(/someone else/)
    expect(() => applyTransition(next, tr('failed', 2), 'Driver', NOW)).toThrow(/reason/)
  })

  it('simulates 15 trucks including stale and offline ones', () => {
    let now = NOW
    const s = new FleetSimulator(() => now)
    const before = s.snapshot()
    expect(before.positions).toHaveLength(15)
    const states = before.positions.map((p) => freshness(p, now))
    expect(states.filter((x) => x === 'live')).toHaveLength(11)
    expect(states).toContain('stale')
    expect(states).toContain('offline')
    now += 2000
    s.tick()
    expect(s.snapshot().positions[0]!.lat).not.toBe(before.positions[0]!.lat)
    for (let i = 0; i < 300; i++) { now += 2000; s.tick() }
    expect(s.snapshot().positions).toHaveLength(15)
  })

  it('marks positions stale and offline and validates telemetry', () => {
    const p = sim.snapshot().positions[0]!
    expect(freshness(p, NOW + 119_000)).toBe('live')
    expect(freshness(p, NOW + 120_000)).toBe('stale')
    expect(freshness(p, NOW + 600_000)).toBe('offline')
    expect(freshness(undefined, NOW)).toBe('offline')
    expect(() => parseTelemetry({ ...p, lat: 200 })).toThrow()
  })
})
