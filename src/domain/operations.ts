import type {
  Assignment, Defect, Driver, FleetData, FleetSnapshot, FuelEntry, LicenceClass, PalletAccount,
  PalletMovement, StoreName, Vehicle,
} from './types'
import { LICENCE_CLASSES, STORES } from './types'
import { DAY, HOUR, daysBetween, formatDate, isDate, num, today } from './time'
import { assessFatigue } from './fatigue'

export const PRESTART_ITEMS: readonly { key: string; label: string }[] = [
  { key: 'tyres', label: 'Tyres, wheels and wheel nuts' },
  { key: 'brakes', label: 'Brakes, air pressure and air lines' },
  { key: 'lights', label: 'Lights, indicators and reflectors' },
  { key: 'fluids', label: 'Engine fluids, leaks and windscreen' },
  { key: 'steering', label: 'Steering, mirrors and horn' },
  { key: 'body', label: 'Curtains, doors, straps and load restraint' },
  { key: 'tailgate', label: 'Tail lift and steps' },
  { key: 'coupling', label: 'Trailer coupling and turntable' },
  { key: 'emergency', label: 'Fire extinguisher, first aid and emergency kit' },
]

export function vehicleName(v: Vehicle | undefined): string {
  return v ? `${v.fleetNo} · ${v.registration}` : 'Unknown vehicle'
}

export function licenceCovers(held: LicenceClass, required: LicenceClass): boolean {
  return LICENCE_CLASSES.indexOf(held) >= LICENCE_CLASSES.indexOf(required)
}

export function requiredLicenceFor(vehicle: Vehicle, trailer?: Vehicle | null): LicenceClass {
  let required = vehicle.requiredLicence
  if (trailer) {
    const trailerReq: LicenceClass = (trailer.maxMassKg ?? 0) > 9000 ? 'HC' : required
    if (LICENCE_CLASSES.indexOf(trailerReq) > LICENCE_CLASSES.indexOf(required)) required = trailerReq
    if (vehicle.kind === 'prime_mover' && LICENCE_CLASSES.indexOf(required) < LICENCE_CLASSES.indexOf('HC')) required = 'HC'
  }
  return required
}

export function isGrounding(d: Defect): boolean {
  return !d.deletedAt && d.status !== 'closed' && (d.severity === 'major' || d.severity === 'critical')
}

export interface Alert {
  id: string
  severity: 'critical' | 'warning'
  category: 'vehicle' | 'driver' | 'maintenance' | 'defect' | 'fatigue' | 'equipment' | 'pallets'
  title: string
  detail: string
  to: string
  entityId: string
  /** Days until due; used for sorting. */
  order: number
}

export const WARNING_DAYS = 30
export const SERVICE_WARNING_KM = 1000

export type DateState = 'none' | 'ok' | 'soon' | 'overdue'
export function dateState(date: string | null, nowDate: string): DateState {
  if (!date) return 'none'
  const d = daysBetween(nowDate, date)
  if (d < 0) return 'overdue'
  if (d <= WARNING_DAYS) return 'soon'
  return 'ok'
}

export function describeDue(date: string, nowDate: string): string {
  const d = daysBetween(nowDate, date)
  if (d < 0) return `overdue by ${-d} day${d === -1 ? '' : 's'} (${formatDate(date)})`
  if (d === 0) return `due today (${formatDate(date)})`
  return `due in ${d} day${d === 1 ? '' : 's'} (${formatDate(date)})`
}

function dateAlerts(
  out: Alert[], base: { id: string; category: Alert['category']; title: string; to: string; entityId: string },
  date: string | null, nowDate: string,
): void {
  const s = dateState(date, nowDate)
  if (!date || (s !== 'soon' && s !== 'overdue')) return
  out.push({
    ...base, severity: s === 'overdue' ? 'critical' : 'warning',
    detail: `${base.title} ${describeDue(date, nowDate)}`, order: daysBetween(nowDate, date),
  })
}

export function vehicleAlerts(v: Vehicle, now: number): Alert[] {
  if (v.status === 'retired' || v.deletedAt) return []
  const t = today(now)
  const out: Alert[] = []
  const b = { entityId: v.id, to: `/vehicles?edit=${encodeURIComponent(v.id)}` }
  dateAlerts(out, { ...b, id: v.id + ':rego', category: 'vehicle', title: 'Registration' }, v.regoExpiry, t)
  dateAlerts(out, { ...b, id: v.id + ':coi', category: 'vehicle', title: 'Certificate of inspection' }, v.coiExpiry, t)
  dateAlerts(out, { ...b, id: v.id + ':insurance', category: 'vehicle', title: 'Insurance' }, v.insuranceExpiry, t)

  const to = `/maintenance?vehicle=${encodeURIComponent(v.id)}`
  const ds = dateState(v.nextServiceDate, t)
  const kmLeft = v.kind !== 'trailer' && v.nextServiceKm !== null ? v.nextServiceKm - v.odometerKm : null
  const kmOver = kmLeft !== null && kmLeft <= 0
  const kmSoon = kmLeft !== null && kmLeft > 0 && kmLeft <= SERVICE_WARNING_KM
  if (ds === 'overdue' || ds === 'soon' || kmOver || kmSoon) {
    const parts: string[] = []
    if (v.nextServiceDate && (ds === 'overdue' || ds === 'soon')) parts.push(describeDue(v.nextServiceDate, t))
    if (kmLeft !== null && (kmOver || kmSoon)) {
      parts.push(kmLeft < 0 ? `overdue by ${num(-kmLeft)} km` : kmLeft === 0 ? 'due now by odometer' : `due in ${num(kmLeft)} km`)
    }
    const critical = ds === 'overdue' || kmOver
    out.push({
      id: v.id + ':service', category: 'maintenance', severity: critical ? 'critical' : 'warning',
      title: 'Service', detail: 'Service ' + parts.join('; '), to, entityId: v.id,
      order: critical ? -1 : kmSoon ? Math.min(kmLeft / 100, ds === 'soon' && v.nextServiceDate ? daysBetween(t, v.nextServiceDate) : 30) : daysBetween(t, v.nextServiceDate ?? t),
    })
  }
  return out
}

export function driverAlerts(d: Driver, now: number): Alert[] {
  if (d.status === 'inactive' || d.deletedAt) return []
  const out: Alert[] = []
  const b = { entityId: d.id, category: 'driver' as const, to: `/drivers?edit=${encodeURIComponent(d.id)}` }
  dateAlerts(out, { ...b, id: d.id + ':licence', title: `${d.licenceClass} licence` }, d.licenceExpiry, today(now))
  if (d.fatiguePlan !== 'standard') {
    dateAlerts(out, { ...b, id: d.id + ':accreditation', title: 'Fatigue accreditation' }, d.accreditationExpiry, today(now))
  }
  return out
}

export function allAlerts(data: FleetSnapshot, now: number): Alert[] {
  const out: Alert[] = []
  const vehicles = new Map(data.vehicles.map((v) => [v.id, v]))
  for (const v of data.vehicles) {
    out.push(...vehicleAlerts(v, now))
    if (v.status === 'off_road') {
      out.push({
        id: v.id + ':offroad', severity: 'critical', category: 'vehicle', title: 'Off road',
        detail: v.offRoadReason || 'Vehicle is off road', entityId: v.id,
        to: `/vehicles?edit=${encodeURIComponent(v.id)}`, order: -100,
      })
    }
  }
  for (const d of data.drivers) {
    out.push(...driverAlerts(d, now))
    if (d.status === 'inactive') continue
    const f = assessFatigue(d.id, data.fatigueEntries, now)
    if (f.level === 'warning' || f.level === 'breach') {
      out.push({
        id: d.id + ':fatigue', severity: f.level === 'breach' ? 'critical' : 'warning', category: 'fatigue',
        title: f.level === 'breach' ? 'Fatigue limit exceeded' : 'Fatigue warning',
        detail: f.messages[0]?.text ?? '', entityId: d.id,
        to: `/drivers?fatigue=${encodeURIComponent(d.id)}`, order: f.level === 'breach' ? -90 : -2,
      })
    }
  }
  for (const d of data.defects) {
    if (d.status === 'closed') continue
    out.push({
      id: d.id + ':defect', severity: d.severity === 'minor' ? 'warning' : 'critical', category: 'defect',
      title: `${d.category} defect`, detail: d.description, entityId: d.vehicleId,
      to: '/checks', order: d.severity === 'minor' ? 5 : -80,
    })
  }
  for (const j of data.palletJacks) {
    if (j.status === 'retired') continue
    dateAlerts(out, { id: j.id + ':service', category: 'equipment', title: `Pallet jack ${j.assetNo} service`, to: '/equipment', entityId: j.id }, j.nextServiceDate, today(now))
    if (j.kind === 'electric' && j.chargeState === 'needs_charge') {
      out.push({ id: j.id + ':charge', category: 'equipment', severity: 'warning', title: 'Pallet jack needs charging', detail: `${j.assetNo} is not on charge`, to: '/equipment', entityId: j.id, order: 3 })
    }
    if (j.status === 'fault') {
      out.push({ id: j.id + ':fault', category: 'equipment', severity: 'warning', title: 'Pallet jack fault', detail: `${j.assetNo} is out of use`, to: '/equipment', entityId: j.id, order: 1 })
    }
  }
  for (const ty of data.tyres) {
    if (ty.status === 'fitted' && ty.treadMm < 1.5 && vehicles.get(ty.vehicleId)?.status !== 'retired') {
      out.push({ id: ty.id + ':tread', category: 'maintenance', severity: 'critical', title: 'Tyre tread below 1.5 mm', detail: `${ty.position}: ${ty.treadMm} mm`, entityId: ty.vehicleId, to: `/maintenance?vehicle=${encodeURIComponent(ty.vehicleId)}&tab=tyres`, order: -50 })
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? a.order - b.order : a.severity === 'critical' ? -1 : 1))
}

/** Reasons an assignment should not go ahead, plus non-blocking warnings. */
export function checkAssignment(
  a: Pick<Assignment, 'date' | 'driverId' | 'vehicleId' | 'trailerId' | 'startTime' | 'endTime' | 'status' | 'jackId'>,
  data: FleetSnapshot, now: number, selfId?: string,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = []
  const warnings: string[] = []
  if (a.status === 'cancelled' || a.status === 'completed') return { errors, warnings }
  const driver = data.drivers.find((d) => d.id === a.driverId)
  const vehicle = data.vehicles.find((v) => v.id === a.vehicleId)
  const trailer = a.trailerId ? data.vehicles.find((v) => v.id === a.trailerId) : undefined
  if (!driver) errors.push('Choose a driver.')
  if (!vehicle || vehicle.kind === 'trailer') errors.push('Choose a truck.')
  if (a.trailerId && (!trailer || trailer.kind !== 'trailer')) errors.push('Choose a trailer.')
  if (vehicle?.kind === 'prime_mover' && !a.trailerId) errors.push('A prime mover needs a trailer.')
  if (driver) {
    if (driver.status !== 'available') errors.push(`${driver.name} is ${driver.status === 'leave' ? 'on leave' : 'inactive'}.`)
    if (driver.licenceExpiry < a.date) errors.push(`${driver.name}'s licence expires before this run.`)
    if (vehicle) {
      const req = requiredLicenceFor(vehicle, trailer)
      if (!licenceCovers(driver.licenceClass, req)) errors.push(`This combination requires ${req}; ${driver.name} holds ${driver.licenceClass}.`)
    }
    if (a.date === today(now)) {
      const f = assessFatigue(driver.id, data.fatigueEntries, now)
      if (f.level === 'breach') errors.push(`${driver.name} has exceeded a fatigue limit.`)
      else if (f.level === 'warning') warnings.push(`${driver.name}: ${f.messages[0]?.text ?? 'fatigue warning'}`)
    }
  }
  for (const v of [vehicle, trailer]) {
    if (!v) continue
    if (v.status !== 'active') errors.push(`${v.fleetNo} is ${v.status === 'off_road' ? 'off road' : 'retired'}.`)
    if (v.regoExpiry && v.regoExpiry < a.date) errors.push(`${v.fleetNo} registration will be expired.`)
    if (v.coiExpiry && v.coiExpiry < a.date) errors.push(`${v.fleetNo} certificate of inspection will be expired.`)
    if (v.nextServiceDate && v.nextServiceDate < a.date) warnings.push(`${v.fleetNo} service will be overdue.`)
    else if (v.kind !== 'trailer' && v.nextServiceKm !== null && v.odometerKm >= v.nextServiceKm) warnings.push(`${v.fleetNo} service is overdue by kilometres.`)
  }
  if (a.jackId) {
    const j = data.palletJacks.find((x) => x.id === a.jackId)
    if (!j || j.status !== 'available') errors.push('The selected pallet jack is not available.')
  }
  if (a.endTime <= a.startTime) errors.push('Finish time must be after start time on the same day.')
  else {
    const mins = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5))
    if (mins(a.endTime) - mins(a.startTime) > 12 * 60) warnings.push('This run is longer than 12 hours. Check rest breaks and fatigue limits.')
  }
  for (const o of data.assignments) {
    if (o.id === selfId || o.deletedAt || o.date !== a.date || o.status === 'cancelled' || o.status === 'completed') continue
    if (!(a.startTime < o.endTime && o.startTime < a.endTime)) continue
    if (o.driverId === a.driverId) errors.push(`Driver is already assigned to ${o.runName}.`)
    const ids = [a.vehicleId, a.trailerId].filter(Boolean)
    if (ids.includes(o.vehicleId) || (o.trailerId && ids.includes(o.trailerId))) errors.push(`Vehicle is already assigned to ${o.runName}.`)
    if (a.jackId && o.jackId === a.jackId) errors.push(`Pallet jack is already assigned to ${o.runName}.`)
  }
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] }
}

export interface FuelStats {
  vehicleId: string
  litres: number
  fuelCost: number
  distanceKm: number
  measuredLitres: number
  litresPer100Km: number | null
}

/** Full-to-full consumption. The first full fill is the baseline; partial fills accumulate until the next full one. */
export function fuelStats(vehicleId: string, entries: FuelEntry[]): FuelStats {
  const list = entries.filter((e) => e.vehicleId === vehicleId && !e.deletedAt)
    .sort((a, b) => a.odometerKm - b.odometerKm || a.date.localeCompare(b.date))
  const diesel = list.filter((e) => e.fuelType === 'diesel')
  let baseline: number | null = null
  let pending = 0
  let distanceKm = 0
  let measuredLitres = 0
  for (const e of diesel) {
    if (baseline === null) {
      if (e.fullTank) baseline = e.odometerKm
      continue
    }
    pending += e.litres
    if (e.fullTank) {
      const dist = e.odometerKm - baseline
      if (dist > 0) {
        distanceKm += dist
        measuredLitres += pending
      }
      baseline = e.odometerKm
      pending = 0
    }
  }
  return {
    vehicleId,
    litres: diesel.reduce((s, e) => s + e.litres, 0),
    fuelCost: list.reduce((s, e) => s + e.cost, 0),
    distanceKm, measuredLitres,
    litresPer100Km: distanceKm > 0 ? (measuredLitres / distanceKm) * 100 : null,
  }
}

export function movementDelta(m: Pick<PalletMovement, 'type' | 'quantity' | 'confirmed'>): number {
  if (!m.confirmed) return 0
  switch (m.type) {
    case 'received': return m.quantity
    case 'transferred':
    case 'returned': return -m.quantity
    case 'adjustment': return m.quantity
  }
}

export function palletBalance(account: PalletAccount, movements: PalletMovement[]) {
  const list = movements.filter((m) => m.accountId === account.id && !m.deletedAt)
  const sum = (type: PalletMovement['type']) =>
    list.filter((m) => m.type === type && m.confirmed).reduce((s, m) => s + m.quantity, 0)
  const balance = account.openingBalance + list.reduce((s, m) => s + movementDelta(m), 0)
  const pending = list.filter((m) => !m.confirmed)
  return {
    balance,
    received: sum('received'),
    transferred: sum('transferred'),
    returned: sum('returned'),
    pendingOut: pending.filter((m) => m.type === 'transferred' || m.type === 'returned').reduce((s, m) => s + m.quantity, 0),
    pendingIn: pending.filter((m) => m.type === 'received').reduce((s, m) => s + m.quantity, 0),
    dailyHire: Math.max(0, balance) * account.dailyHireRate,
    statementDifference: account.lastStatementBalance === null ? null : account.lastStatementBalance - balance,
  }
}

const normaliseRego = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

function need(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** Validate one proposed record against the rest of the snapshot. */
export function validateRecord<K extends StoreName>(store: K, record: FleetData[K], data: FleetSnapshot, now: number): void {
  const r = record as unknown as Record<string, unknown>
  need(typeof r.id === 'string' && r.id.length > 0, 'Record id is missing.')
  for (const [k, v] of Object.entries(r)) {
    if (typeof v === 'number') need(Number.isFinite(v), `${k} must be a number.`)
  }
  const requiredText = (...keys: string[]) => {
    for (const k of keys) need(typeof r[k] === 'string' && (r[k] as string).trim().length > 0, `${fieldName(k)} is required.`)
  }
  const nonNegative = (...keys: string[]) => {
    for (const k of keys) {
      const v = r[k]
      if (v !== null && v !== undefined) need(typeof v === 'number' && v >= 0, `${fieldName(k)} must be zero or more.`)
    }
  }
  const dates = (...keys: string[]) => {
    for (const k of keys) {
      const v = r[k]
      if (v !== null && v !== undefined) need(typeof v === 'string' && isDate(v), `${fieldName(k)} must be a valid date.`)
    }
  }
  const exists = <S extends StoreName>(s: S, id: unknown, name: string, optional = false) => {
    if ((id === null || id === undefined || id === '') && optional) return
    need(typeof id === 'string' && (data[s] as { id: string }[]).some((x) => x.id === id), `Choose a valid ${name}.`)
  }
  const others = () => (data[store] as { id: string }[]).filter((x) => x.id !== record.id)

  nonNegative('odometerKm', 'maxMassKg', 'gcmKg', 'heightM', 'palletCapacity', 'nextServiceKm', 'cost', 'partsCost',
    'labourCost', 'amount', 'dailyHireRate', 'treadMm', 'pressureKpa', 'year')
  dates('regoExpiry', 'coiExpiry', 'insuranceExpiry', 'nextServiceDate', 'licenceExpiry', 'accreditationExpiry',
    'date', 'nextDueDate', 'lastStatementDate', 'fittedDate', 'inspectedDate')

  switch (store) {
    case 'vehicles': {
      const v = record as Vehicle
      requiredText('fleetNo', 'registration')
      need(['rigid', 'prime_mover', 'trailer'].includes(v.kind), 'Choose a vehicle type.')
      need(['active', 'off_road', 'retired'].includes(v.status), 'Choose a vehicle status.')
      need(LICENCE_CLASSES.includes(v.requiredLicence), 'Choose a required licence.')
      need(typeof v.odometerKm === 'number', 'Odometer is required.')
      const list = others() as Vehicle[]
      need(!list.some((o) => o.fleetNo.trim().toUpperCase() === v.fleetNo.trim().toUpperCase()), 'Another vehicle already uses this fleet number.')
      need(!list.some((o) => o.regoState === v.regoState && normaliseRego(o.registration) === normaliseRego(v.registration)), 'Another vehicle already uses this registration.')
      if (v.status !== 'off_road') {
        const grounding = data.defects.find((d) => d.vehicleId === v.id && isGrounding(d))
        need(!grounding || v.status === 'retired', `${v.fleetNo} has an unresolved ${grounding?.severity ?? ''} defect and must stay off road until it is signed off.`)
      }
      break
    }
    case 'drivers': {
      requiredText('name', 'licenceExpiry')
      need(LICENCE_CLASSES.includes((record as Driver).licenceClass), 'Choose a licence class.')
      break
    }
    case 'preStartChecks': {
      const p = record as FleetData['preStartChecks']
      exists('vehicles', p.vehicleId, 'vehicle')
      exists('vehicles', p.trailerId, 'trailer', true)
      exists('drivers', p.driverId, 'driver')
      need(Number.isFinite(Date.parse(p.checkedAt)), 'Check time is required.')
      need(p.items.length > 0, 'Complete the checklist.')
      break
    }
    case 'defects':
      exists('vehicles', r.vehicleId, 'vehicle')
      exists('drivers', r.driverId, 'driver', true)
      requiredText('description', 'category')
      break
    case 'serviceRecords':
      exists('vehicles', r.vehicleId, 'vehicle')
      requiredText('date', 'description')
      break
    case 'fuelEntries': {
      const f = record as FuelEntry
      exists('vehicles', f.vehicleId, 'vehicle')
      exists('drivers', f.driverId, 'driver', true)
      requiredText('date')
      need(data.vehicles.find((v) => v.id === f.vehicleId)?.kind !== 'trailer', 'Fuel can only be logged for a truck.')
      need(typeof f.litres === 'number' && f.litres > 0, 'Litres must be greater than zero.')
      need(typeof f.cost === 'number' && typeof f.odometerKm === 'number', 'Cost and odometer are required.')
      break
    }
    case 'expenses':
      exists('vehicles', r.vehicleId, 'vehicle', true)
      requiredText('date', 'description')
      need(typeof r.amount === 'number', 'Amount is required.')
      break
    case 'palletAccounts': {
      const p = record as PalletAccount
      requiredText('name')
      need(['CHEP', 'Loscam', 'Plain'].includes(p.provider), 'Choose a pallet provider.')
      need(Number.isInteger(p.openingBalance) && p.openingBalance >= 0, 'Opening balance must be a whole number, zero or more.')
      need(p.lastStatementBalance === null || Number.isInteger(p.lastStatementBalance), 'Statement balance must be a whole number.')
      need(palletBalance(p, data.palletMovements).balance >= 0, 'This change would make the pallet balance negative.')
      break
    }
    case 'palletMovements': {
      const m = record as PalletMovement
      exists('palletAccounts', m.accountId, 'pallet account')
      exists('vehicles', m.vehicleId, 'vehicle', true)
      requiredText('date', 'counterparty')
      need(['received', 'transferred', 'returned', 'adjustment'].includes(m.type), 'Choose a movement type.')
      need(Number.isInteger(m.quantity) && m.quantity !== 0, 'Quantity must be a whole number other than zero.')
      if (m.type !== 'adjustment') need(m.quantity > 0, 'Quantity must be greater than zero.')
      if (m.confirmed && m.type !== 'adjustment') requiredText('docket')
      const account = data.palletAccounts.find((a) => a.id === m.accountId)
      if (account) {
        const list = [...data.palletMovements.filter((x) => x.id !== m.id), m]
        need(palletBalance(account, list).balance >= 0, 'Not enough pallets on this account for this movement.')
      }
      break
    }
    case 'assignments': {
      const a = record as Assignment
      requiredText('date', 'runName', 'startTime', 'endTime')
      need(/^\d{2}:\d{2}$/.test(a.startTime) && /^\d{2}:\d{2}$/.test(a.endTime), 'Enter valid start and finish times.')
      exists('drivers', a.driverId, 'driver')
      exists('vehicles', a.vehicleId, 'vehicle')
      exists('vehicles', a.trailerId, 'trailer', true)
      exists('palletJacks', a.jackId, 'pallet jack', true)
      const result = checkAssignment(a, data, now, a.id)
      need(result.errors.length === 0, result.errors.join(' '))
      break
    }
    case 'fatigueEntries':
      exists('drivers', r.driverId, 'driver')
      need(['work', 'rest', 'stationary_rest'].includes(String(r.kind)), 'Choose work or rest.')
      break
    case 'palletJacks':
      requiredText('assetNo')
      exists('vehicles', r.vehicleId, 'vehicle', true)
      need(!(others() as FleetData['palletJacks'][]).some((o) => o.assetNo.toUpperCase() === String(r.assetNo).toUpperCase()), 'Another pallet jack uses this asset number.')
      break
    case 'incidents':
      exists('vehicles', r.vehicleId, 'vehicle')
      exists('drivers', r.driverId, 'driver', true)
      requiredText('occurredAt', 'description', 'location')
      break
    case 'tyres':
      exists('vehicles', r.vehicleId, 'vehicle')
      requiredText('position', 'fittedDate', 'inspectedDate')
      need(typeof r.treadMm === 'number', 'Tread depth is required.')
      break
  }
}

function fieldName(k: string): string {
  const s = k.replace(/([A-Z])/g, ' $1').toLowerCase()
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Find records that refer to another record, preventing dangling references on archive. */
export function referencesTo(store: StoreName, id: string, data: FleetSnapshot): string[] {
  const fields: Partial<Record<StoreName, string[]>> = {
    vehicles: ['vehicleId', 'trailerId'],
    drivers: ['driverId'],
    palletAccounts: ['accountId'],
    palletJacks: ['jackId'],
  }
  const keys = fields[store] ?? []
  const out: string[] = []
  for (const s of STORES) {
    let count = 0
    for (const rec of data[s]) {
      const r = rec as unknown as Record<string, unknown>
      if (keys.some((k) => r[k] === id)) count++
    }
    if (count) out.push(`${count} ${s.replace(/([A-Z])/g, ' $1').toLowerCase()}`)
  }
  return out
}

export const AGE = { DAY, HOUR }
