import { ConflictError } from '../domain/storage'
import type { FleetStorage, Write } from '../domain/storage'
import { DEFAULT_DEPOT, DEFAULT_ORG, STORES, emptySnapshot } from '../domain/types'
import type {
  BaseEntity, CheckItem, Defect, Draft, FatigueEntry, FleetData, FleetSnapshot, PalletJack, StoreName, Vehicle,
} from '../domain/types'
import { isGrounding, referencesTo, validateRecord } from '../domain/operations'
import { validateFatigue } from '../domain/fatigue'
import { newId } from './ids'

export class FleetService {
  readonly storage: FleetStorage
  private queue: Promise<unknown> = Promise.resolve()
  private readonly clock: () => number
  readonly demo: boolean

  constructor(storage: FleetStorage, options: { demo?: boolean; clock?: () => number } = {}) {
    this.storage = storage
    this.demo = options.demo ?? false
    this.clock = options.clock ?? Date.now
  }

  now(): number { return this.clock() }
  iso(): string { return new Date(this.clock()).toISOString() }

  /** Serialise read-validate-write cycles within this tab; storage versions protect across tabs. */
  private run<T>(fn: (tx: Transaction) => T | Promise<T>): Promise<T> {
    const task = this.queue.then(async () => {
      const tx = new Transaction(await this.storage.snapshot(), this)
      const result = await fn(tx)
      await tx.save()
      return result
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  create<K extends StoreName>(store: K, draft: Draft<FleetData[K]>): Promise<FleetData[K]> {
    return this.run((tx) => {
      const rec = tx.create(store, draft)
      this.afterSave(tx, store, rec, undefined)
      return tx.find(store, rec.id)
    })
  }

  update<K extends StoreName>(store: K, id: string, patch: Partial<Draft<FleetData[K]>>, expectedVersion?: number): Promise<FleetData[K]> {
    return this.run((tx) => {
      const before = tx.find(store, id)
      if (expectedVersion !== undefined && before.version !== expectedVersion) throw new ConflictError()
      if (store === 'defects') {
        throw new Error('Use the defect workflow to change a defect.')
      }
      if (store === 'preStartChecks') throw new Error('Completed pre-start checks cannot be edited.')
      const rec = tx.update(store, id, patch)
      this.afterSave(tx, store, rec, before)
      return tx.find(store, id)
    })
  }

  archive(store: StoreName, id: string): Promise<void> {
    return this.run((tx) => {
      const rec = tx.find(store, id)
      if (store === 'defects' || store === 'preStartChecks') {
        throw new Error('Safety checks and defects are retained as a history and cannot be removed.')
      }
      const refs = referencesTo(store, id, tx.data)
      if (refs.length) {
        throw new Error(`This record is linked to ${refs.join(', ')}. ${store === 'vehicles' ? 'Mark the vehicle as retired' : store === 'drivers' ? 'Mark the driver as inactive' : 'Keep it for the history'} instead.`)
      }
      if (store === 'palletMovements') {
        const m = rec as FleetData['palletMovements']
        const account = tx.find('palletAccounts', m.accountId)
        const remaining = tx.data.palletMovements.filter((x) => x.id !== id)
        let balance = account.openingBalance
        for (const x of remaining) {
          if (x.accountId !== account.id || !x.confirmed) continue
          balance += x.type === 'received' ? x.quantity : x.type === 'adjustment' ? x.quantity : -x.quantity
        }
        if (balance < 0) throw new Error('Removing this movement would make the pallet balance negative.')
      }
      tx.archive(store, id)
    })
  }

  private afterSave<K extends StoreName>(tx: Transaction, store: K, rec: FleetData[K], before: FleetData[K] | undefined): void {
    if (store === 'vehicles') {
      const v = rec as Vehicle
      if (!before || (before as Vehicle).status !== v.status) {
        // A manual change to off road is independent of defects.
        if (v.status === 'off_road' && !v.manualOffRoad) tx.update('vehicles', v.id, { manualOffRoad: true })
      }
      const current = tx.find('vehicles', v.id)
      const previous = before as Vehicle | undefined
      if (current.status === 'active' && (current.manualOffRoad || current.offRoadReason)) {
        tx.update('vehicles', v.id, { manualOffRoad: false, offRoadReason: '' })
      }
      void previous
    }
    if (store === 'serviceRecords') {
      const s = rec as FleetData['serviceRecords']
      const v = tx.find('vehicles', s.vehicleId)
      const patch: Partial<Vehicle> = {}
      if (s.odometerKm > v.odometerKm) patch.odometerKm = s.odometerKm
      if (s.type === 'scheduled' || s.nextDueDate !== null || s.nextDueKm !== null) {
        // Only the latest scheduled service should reset the vehicle's service schedule.
        const later = tx.data.serviceRecords.some((o) => o.id !== s.id && o.vehicleId === s.vehicleId &&
          (o.type === 'scheduled' || o.nextDueDate !== null || o.nextDueKm !== null) && o.date > s.date)
        if (!later) {
          if (s.nextDueDate !== null || s.type === 'scheduled') patch.nextServiceDate = s.nextDueDate
          if (s.nextDueKm !== null || s.type === 'scheduled') patch.nextServiceKm = s.nextDueKm
        }
      }
      if (Object.keys(patch).length) tx.update('vehicles', v.id, patch)
    }
    if (store === 'fuelEntries') {
      const f = rec as FleetData['fuelEntries']
      this.raiseOdometer(tx, f.vehicleId, f.odometerKm)
    }
  }

  private raiseOdometer(tx: Transaction, vehicleId: string, km: number) {
    const v = tx.find('vehicles', vehicleId)
    if (km > v.odometerKm) tx.update('vehicles', vehicleId, { odometerKm: km })
  }

  private syncVehicle(tx: Transaction, vehicleId: string): void {
    const v = tx.find('vehicles', vehicleId)
    const grounding = tx.data.defects.filter((d) => d.vehicleId === vehicleId && isGrounding(d))
    if (v.status === 'retired') return
    if (grounding.length) {
      tx.update('vehicles', vehicleId, {
        status: 'off_road', offRoadReason: grounding.map((d) => d.description).join('; '),
      })
    } else if (!v.manualOffRoad && v.status === 'off_road') {
      tx.update('vehicles', vehicleId, { status: 'active', offRoadReason: '' })
    }
  }

  submitPreStart(input: {
    vehicleId: string
    trailerId: string | null
    driverId: string
    odometerKm: number
    items: CheckItem[]
    failures: Record<string, { severity: Defect['severity']; description: string }>
    notes: string
  }): Promise<FleetData['preStartChecks']> {
    return this.run((tx) => {
      if (!Number.isFinite(input.odometerKm) || input.odometerKm < 0) throw new Error('Enter a valid odometer reading.')
      const failed = input.items.filter((i) => i.result === 'fail')
      if (input.items.some((i) => !['pass', 'fail', 'na'].includes(i.result))) throw new Error('Answer every checklist item.')
      for (const i of failed) {
        if (!input.failures[i.key]?.description.trim()) throw new Error(`Describe the problem with: ${i.label}.`)
      }
      const at = this.iso()
      const check = tx.create('preStartChecks', {
        vehicleId: input.vehicleId, trailerId: input.trailerId, driverId: input.driverId,
        checkedAt: at, odometerKm: input.odometerKm, items: input.items,
        result: failed.length ? 'fail' : 'pass', notes: input.notes.trim(),
      })
      for (const i of failed) {
        const f = input.failures[i.key]
        if (!f) continue
        tx.create('defects', {
          vehicleId: input.vehicleId, driverId: input.driverId, preStartId: check.id,
          category: i.label, severity: f.severity, description: f.description.trim(), reportedAt: at,
          status: 'open', repairNotes: '', repairedBy: '', repairedAt: null,
          signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0,
          history: [{ at, status: 'open', by: tx.find('drivers', input.driverId).name, note: 'Raised from pre-start check' }],
        })
      }
      this.raiseOdometer(tx, input.vehicleId, input.odometerKm)
      this.syncVehicle(tx, input.vehicleId)
      return check
    })
  }

  reportDefect(input: {
    vehicleId: string; driverId: string | null; category: string; severity: Defect['severity'];
    description: string; reportedBy: string
  }): Promise<Defect> {
    return this.run((tx) => {
      if (!input.reportedBy.trim()) throw new Error('Enter who reported the defect.')
      const at = this.iso()
      const d = tx.create('defects', {
        vehicleId: input.vehicleId, driverId: input.driverId, preStartId: null,
        category: input.category.trim(), severity: input.severity, description: input.description.trim(),
        reportedAt: at, status: 'open', repairNotes: '', repairedBy: '', repairedAt: null,
        signedOffBy: '', signedOffAt: null, signoffNotes: '', cost: 0,
        history: [{ at, status: 'open', by: input.reportedBy.trim(), note: 'Defect reported' }],
      })
      this.syncVehicle(tx, d.vehicleId)
      return d
    })
  }

  progressDefect(id: string, action: 'start' | 'repair' | 'signoff' | 'reject', input: { by: string; note: string; cost?: number }): Promise<Defect> {
    return this.run((tx) => {
      const d = tx.find('defects', id)
      const by = input.by.trim()
      const note = input.note.trim()
      if (!by) throw new Error('Enter the name of the person doing this step.')
      const at = this.iso()
      let patch: Partial<Defect>
      switch (action) {
        case 'start':
          if (d.status !== 'open') throw new Error('Only an open defect can move into repair.')
          patch = { status: 'in_repair' }
          break
        case 'repair':
          if (d.status !== 'in_repair') throw new Error('Start the repair first.')
          if (!note) throw new Error('Describe the repair.')
          if (input.cost !== undefined && (!Number.isFinite(input.cost) || input.cost < 0)) throw new Error('Enter a valid repair cost.')
          patch = { status: 'awaiting_signoff', repairNotes: note, repairedBy: by, repairedAt: at, cost: input.cost ?? d.cost }
          break
        case 'signoff':
          if (d.status !== 'awaiting_signoff') throw new Error('A defect must be repaired before it can be signed off.')
          patch = { status: 'closed', signedOffBy: by, signedOffAt: at, signoffNotes: note }
          break
        case 'reject':
          if (d.status !== 'awaiting_signoff') throw new Error('Only a defect awaiting sign-off can be sent back.')
          if (!note) throw new Error('Give a reason for sending the repair back.')
          patch = { status: 'in_repair' }
          break
      }
      const status = patch.status ?? d.status
      const next = tx.update('defects', id, { ...patch, history: [...d.history, { at, status, by, note }] })
      if (action === 'signoff' && next.cost > 0) {
        const v = tx.find('vehicles', d.vehicleId)
        tx.create('serviceRecords', {
          vehicleId: d.vehicleId, type: 'repair', date: brisbaneDate(at), odometerKm: v.odometerKm,
          description: next.repairNotes, workshop: next.repairedBy, partsCost: 0, labourCost: next.cost,
          nextDueDate: null, nextDueKm: null, defectId: d.id,
        })
      }
      this.syncVehicle(tx, d.vehicleId)
      return next
    })
  }

  /** Close the driver's current period and start a new one, atomically. */
  switchDuty(driverId: string, kind: FatigueEntry['kind']): Promise<void> {
    return this.run((tx) => {
      const at = this.iso()
      const open = tx.data.fatigueEntries.find((e) => e.driverId === driverId && e.end === null)
      if (open?.kind === kind) throw new Error('The driver is already in this state.')
      if (open) {
        if (Date.parse(at) <= Date.parse(open.start)) throw new Error('Wait a moment before changing duty state.')
        tx.update('fatigueEntries', open.id, { end: at })
      }
      const entry = tx.create('fatigueEntries', { driverId, kind, start: at, end: null, notes: '' })
      validateFatigue(entry, tx.data.fatigueEntries, this.now())
    })
  }

  setJackCharge(id: string, chargeState: PalletJack['chargeState']): Promise<void> {
    return this.run((tx) => {
      tx.update('palletJacks', id, { chargeState, chargeUpdatedAt: this.iso() })
    })
  }

  async exportBackup(): Promise<string> {
    const data = await this.storage.snapshot()
    return JSON.stringify({ app: 'fleet-manager', version: 1, exportedAt: this.iso(), demo: this.demo, data }, null, 2)
  }

  async restoreBackup(text: string): Promise<void> {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') throw new Error('This is not a Fleet Manager backup.')
    const p = parsed as Record<string, unknown>
    if (p.app !== 'fleet-manager' || p.version !== 1 || !p.data || typeof p.data !== 'object') {
      throw new Error('This is not a supported Fleet Manager backup.')
    }
    const source = p.data as Record<string, unknown>
    const out = emptySnapshot()
    for (const s of STORES) {
      const rows = source[s]
      if (!Array.isArray(rows)) throw new Error(`Backup is missing ${s}.`)
      const ids = new Set<string>()
      for (const row of rows) {
        if (!row || typeof row !== 'object') throw new Error(`Invalid record in ${s}.`)
        const r = row as BaseEntity
        if (typeof r.id !== 'string' || ids.has(r.id) || !Number.isInteger(r.version) || r.version < 1) {
          throw new Error(`Invalid or duplicate record in ${s}.`)
        }
        ids.add(r.id)
      }
      ;(out as unknown as Record<string, unknown>)[s] = rows
    }
    for (const s of STORES) {
      for (const row of out[s]) {
        if (s === 'assignments') continue // historical assignments are restored as recorded
        validateRecord(s, row as never, out, this.now())
      }
    }
    await this.queue
    await this.storage.replaceAll(out)
  }
}

function brisbaneDate(iso: string): string {
  return new Date(Date.parse(iso) + 10 * 3600_000).toISOString().slice(0, 10)
}

class Transaction {
  readonly data: FleetSnapshot
  private originals = new Map<string, number | null>()
  private writes = new Map<string, Write>()
  private readonly service: FleetService

  constructor(data: FleetSnapshot, service: FleetService) {
    this.data = data
    this.service = service
  }

  find<K extends StoreName>(store: K, id: string): FleetData[K] {
    const r = (this.data[store] as FleetData[K][]).find((x) => x.id === id && !x.deletedAt)
    if (!r) throw new Error('Record not found. It may have been removed.')
    return r
  }

  create<K extends StoreName>(store: K, draft: Draft<FleetData[K]>): FleetData[K] {
    const at = this.service.iso()
    const rec = {
      ...draft, id: newId(), organisationId: DEFAULT_ORG, depotId: DEFAULT_DEPOT,
      createdAt: at, updatedAt: at, version: 1, deletedAt: null, demo: this.service.demo,
    } as unknown as FleetData[K]
    this.originals.set(store + ':' + rec.id, null)
    ;(this.data[store] as FleetData[K][]).push(rec)
    this.track(store, rec)
    return rec
  }

  update<K extends StoreName>(store: K, id: string, patch: Partial<Draft<FleetData[K]>>): FleetData[K] {
    const before = this.find(store, id)
    const key = store + ':' + id
    if (!this.originals.has(key)) this.originals.set(key, before.version)
    const rec = {
      ...before, ...patch, id: before.id, organisationId: before.organisationId, depotId: before.depotId,
      createdAt: before.createdAt, demo: before.demo, version: before.version + 1, updatedAt: this.service.iso(),
    } as FleetData[K]
    const rows = this.data[store] as FleetData[K][]
    rows[rows.findIndex((r) => r.id === id)] = rec
    this.track(store, rec)
    return rec
  }

  archive(store: StoreName, id: string): void {
    const before = this.data[store].find((r) => r.id === id)
    if (!before) throw new Error('Record not found.')
    const key = store + ':' + id
    if (!this.originals.has(key)) this.originals.set(key, before.version)
    const at = this.service.iso()
    ;(this.data as unknown as Record<string, BaseEntity[]>)[store] =
      (this.data[store] as BaseEntity[]).filter((r) => r.id !== id)
    this.writes.set(key, {
      store, value: { ...before, deletedAt: at, updatedAt: at, version: before.version + 1 },
      expectedVersion: this.originals.get(key) ?? null,
    } as Write)
  }

  private track<K extends StoreName>(store: K, value: FleetData[K]): void {
    this.writes.set(store + ':' + value.id, {
      store, value, expectedVersion: this.originals.get(store + ':' + value.id) ?? null,
    } as Write)
  }

  async save(): Promise<void> {
    const writes = [...this.writes.values()]
    // Normalise revisions so one transaction increments each record only once.
    for (let i = 0; i < writes.length; i++) {
      const w = writes[i]
      if (!w) continue
      const expected = w.expectedVersion === null ? 1 : w.expectedVersion + 1
      if (w.value.version !== expected) {
        const fixed = { ...w.value, version: expected }
        const rows = this.data[w.store] as BaseEntity[]
        const idx = rows.findIndex((r) => r.id === w.value.id)
        if (idx >= 0) rows[idx] = fixed
        writes[i] = { ...w, value: fixed } as Write
      }
    }
    for (const w of writes) {
      if (w.value.deletedAt) continue
      const row = this.find(w.store, w.value.id)
      validateRecord(w.store, row, this.data, this.service.now())
      if (w.store === 'fatigueEntries') validateFatigue(row as FleetData['fatigueEntries'], this.data.fatigueEntries, this.service.now())
    }
    if (writes.length) await this.service.storage.commit(writes)
  }
}
