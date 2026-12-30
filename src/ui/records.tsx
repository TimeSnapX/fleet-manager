/* eslint-disable react-refresh/only-export-components */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { useApp, errorMessage } from '../app/AppContext'
import type { BaseEntity, Draft, FleetData, FleetSnapshot, StoreName } from '../domain/types'
import { LICENCE_CLASSES } from '../domain/types'
import { checkAssignment, vehicleName } from '../domain/operations'
import { formatDate, label, money, num, today, toLocalInput, fromLocalInput } from '../domain/time'
import { Badge, Empty, Modal } from './common'

type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'time' | 'select' | 'checkbox'
export interface Field {
  key: string
  label: string
  type?: FieldType
  required?: boolean
  options?: string[] | ((data: FleetSnapshot) => { value: string; label: string }[])
  optional?: boolean
  nullable?: boolean
  min?: number
  max?: number
  step?: string
  hint?: string
  wide?: boolean
}

const STATES = ['QLD', 'NSW', 'VIC', 'SA', 'WA', 'TAS', 'NT', 'ACT']
const vehicleOptions = (d: FleetSnapshot) => [...d.vehicles]
  .sort((a, b) => a.fleetNo.localeCompare(b.fleetNo, 'en', { numeric: true }))
  .map((v) => ({ value: v.id, label: `${vehicleName(v)}${v.status !== 'active' ? ' (' + label(v.status) + ')' : ''}` }))
const truckOptions = (d: FleetSnapshot) => vehicleOptions({ ...d, vehicles: d.vehicles.filter((v) => v.kind !== 'trailer') })
const trailerOptions = (d: FleetSnapshot) => vehicleOptions({ ...d, vehicles: d.vehicles.filter((v) => v.kind === 'trailer') })
const driverOptions = (d: FleetSnapshot) => [...d.drivers].sort((a, b) => a.name.localeCompare(b.name))
  .map((v) => ({ value: v.id, label: `${v.name} (${v.licenceClass})` }))

const f = (key: string, title: string, type: FieldType = 'text', extra: Partial<Field> = {}): Field => ({ key, label: title, type, ...extra })
const req = { required: true }
const opt = { nullable: true }
const select = (key: string, title: string, options: Field['options'], extra: Partial<Field> = {}): Field => f(key, title, 'select', { options, ...extra })
const notes = f('notes', 'Notes', 'textarea', { wide: true })

export interface Definition<K extends StoreName> {
  singular: string
  fields: Field[]
  defaults(now: number): Draft<FleetData[K]>
}

type Defs = { [K in StoreName]?: Definition<K> }

export const DEFINITIONS: Defs = {
  vehicles: {
    singular: 'vehicle',
    fields: [
      f('fleetNo', 'Fleet number', 'text', req),
      select('kind', 'Type', ['rigid', 'prime_mover', 'trailer'], req),
      f('registration', 'Registration', 'text', req),
      select('regoState', 'Registration state', STATES, req),
      f('make', 'Make'), f('model', 'Model'), f('year', 'Year', 'number', { ...opt, step: '1', min: 1950, max: 2100 }),
      f('vin', 'VIN'), f('body', 'Body type'),
      select('requiredLicence', 'Required licence', [...LICENCE_CLASSES], req),
      select('status', 'Status', ['active', 'off_road', 'retired'], req),
      f('offRoadReason', 'Off-road reason'),
      f('odometerKm', 'Odometer (km)', 'number', { ...req, min: 0, step: '1' }),
      f('maxMassKg', 'GVM / trailer ATM (kg)', 'number', { ...opt, min: 0 }),
      f('gcmKg', 'GCM (kg)', 'number', { ...opt, min: 0 }),
      f('heightM', 'Height (m)', 'number', { ...opt, min: 0, step: '0.01' }),
      f('palletCapacity', 'Pallet capacity', 'number', { ...opt, min: 0, step: '1' }),
      f('regoExpiry', 'Registration expiry', 'date', opt),
      f('coiExpiry', 'Certificate of inspection expiry', 'date', opt),
      f('insuranceExpiry', 'Insurance expiry', 'date', opt),
      f('nextServiceDate', 'Next service date', 'date', opt),
      f('nextServiceKm', 'Next service (km)', 'number', { ...opt, min: 0, step: '1' }),
      notes,
    ],
    defaults: () => ({
      fleetNo: '', kind: 'rigid', registration: '', regoState: 'QLD', make: '', model: '', year: null, vin: '',
      body: 'Curtainsider', requiredLicence: 'HR', status: 'active', manualOffRoad: false, offRoadReason: '',
      odometerKm: 0, maxMassKg: null, gcmKg: null, heightM: null, palletCapacity: null,
      regoExpiry: null, coiExpiry: null, insuranceExpiry: null, nextServiceDate: null, nextServiceKm: null, notes: '',
    }),
  },
  drivers: {
    singular: 'driver',
    fields: [
      f('name', 'Name', 'text', req),
      select('employment', 'Employment', ['permanent', 'casual', 'agency'], req),
      f('phone', 'Phone'),
      select('status', 'Availability', ['available', 'leave', 'inactive'], req),
      select('licenceClass', 'Licence class', [...LICENCE_CLASSES], req),
      select('licenceState', 'Licence state', STATES, req),
      f('licenceExpiry', 'Licence expiry', 'date', req),
      f('licenceConditions', 'Licence conditions'),
      select('fatiguePlan', 'Fatigue plan', ['standard', 'bfm', 'ach'], req),
      f('accreditationExpiry', 'Fatigue accreditation expiry', 'date', opt),
      notes,
    ],
    defaults: () => ({
      name: '', employment: 'permanent', phone: '', licenceClass: 'HR', licenceState: 'QLD',
      licenceExpiry: '', licenceConditions: '', fatiguePlan: 'standard', accreditationExpiry: null,
      status: 'available', notes: '',
    }),
  },
  serviceRecords: {
    singular: 'service record',
    fields: [
      select('vehicleId', 'Vehicle', vehicleOptions, req),
      select('type', 'Work type', ['scheduled', 'repair', 'inspection', 'tyres'], req),
      f('date', 'Date', 'date', req),
      f('odometerKm', 'Odometer (km)', 'number', { ...req, min: 0, step: '1' }),
      f('description', 'Work performed', 'textarea', { ...req, wide: true }),
      f('workshop', 'Workshop'),
      f('partsCost', 'Parts cost ($)', 'number', { ...req, min: 0, step: '0.01' }),
      f('labourCost', 'Labour cost ($)', 'number', { ...req, min: 0, step: '0.01' }),
      f('nextDueDate', 'Next service date', 'date', opt),
      f('nextDueKm', 'Next service (km)', 'number', { ...opt, min: 0, step: '1' }),
    ],
    defaults: (now) => ({
      vehicleId: '', type: 'scheduled', date: today(now), odometerKm: 0, description: '', workshop: '',
      partsCost: 0, labourCost: 0, nextDueDate: null, nextDueKm: null, defectId: null,
    }),
  },
  fuelEntries: {
    singular: 'fuel entry',
    fields: [
      select('vehicleId', 'Truck', truckOptions, req),
      select('driverId', 'Driver', driverOptions, opt),
      f('date', 'Date', 'date', req),
      f('odometerKm', 'Odometer (km)', 'number', { ...req, min: 0, step: '1' }),
      select('fuelType', 'Fuel type', ['diesel', 'adblue'], req),
      f('litres', 'Litres', 'number', { ...req, min: 0.01, step: '0.01' }),
      f('cost', 'Total cost ($)', 'number', { ...req, min: 0, step: '0.01' }),
      f('fullTank', 'Full tank', 'checkbox', { hint: 'Consumption is measured between full tanks.' }),
      f('station', 'Station'), notes,
    ],
    defaults: (now) => ({
      vehicleId: '', driverId: null, date: today(now), odometerKm: 0, fuelType: 'diesel',
      litres: 0, cost: 0, fullTank: true, station: '', notes: '',
    }),
  },
  expenses: {
    singular: 'expense',
    fields: [
      select('vehicleId', 'Vehicle', vehicleOptions, opt),
      f('date', 'Date', 'date', req),
      select('category', 'Category', ['registration', 'insurance', 'tolls', 'tyres', 'other'], req),
      f('amount', 'Amount ($)', 'number', { ...req, min: 0, step: '0.01' }),
      f('description', 'Description', 'text', { ...req, wide: true }),
    ],
    defaults: (now) => ({ vehicleId: null, date: today(now), category: 'tolls', amount: 0, description: '' }),
  },
  palletAccounts: {
    singular: 'pallet account',
    fields: [
      select('provider', 'Provider', ['CHEP', 'Loscam', 'Plain'], req),
      f('name', 'Account name', 'text', req),
      f('accountNumber', 'Account number'),
      f('openingBalance', 'Opening balance', 'number', { ...req, min: 0, step: '1' }),
      f('dailyHireRate', 'Daily hire per pallet ($)', 'number', { ...req, min: 0, step: '0.001' }),
      f('lastStatementBalance', 'Latest provider statement balance', 'number', { ...opt, step: '1' }),
      f('lastStatementDate', 'Statement date', 'date', opt),
      notes,
    ],
    defaults: () => ({
      provider: 'CHEP', name: '', accountNumber: '', openingBalance: 0, dailyHireRate: 0,
      lastStatementBalance: null, lastStatementDate: null, notes: '',
    }),
  },
  palletMovements: {
    singular: 'pallet movement',
    fields: [
      select('accountId', 'Pallet account', (d) => d.palletAccounts.map((a) => ({ value: a.id, label: a.name })), req),
      select('type', 'Movement', () => [
        { value: 'received', label: 'Received onto account (+)' },
        { value: 'transferred', label: 'Transferred to customer (−)' },
        { value: 'returned', label: 'Returned to pallet provider (−)' },
        { value: 'adjustment', label: 'Stock adjustment (+/−)' },
      ], { required: true }),
      f('quantity', 'Quantity', 'number', { ...req, step: '1', hint: 'Use a negative number only for an adjustment.' }),
      f('date', 'Date', 'date', req),
      f('counterparty', 'Counterparty', 'text', req),
      select('vehicleId', 'Truck', truckOptions, opt),
      f('docket', 'Docket reference', 'text', { hint: 'Required when the movement is confirmed.' }),
      f('confirmed', 'Transfer confirmed', 'checkbox', { hint: 'Unconfirmed movements do not change the balance.' }),
      notes,
    ],
    defaults: (now) => ({
      accountId: '', date: today(now), type: 'received', quantity: 1, counterparty: '',
      vehicleId: null, docket: '', confirmed: true, notes: '',
    }),
  },
  assignments: {
    singular: 'run assignment',
    fields: [
      f('runName', 'Run name', 'text', req), f('region', 'Region'),
      f('date', 'Date', 'date', req),
      select('status', 'Status', ['planned', 'active', 'completed', 'cancelled'], req),
      select('driverId', 'Driver', driverOptions, req),
      select('vehicleId', 'Truck', truckOptions, req),
      select('trailerId', 'Trailer', trailerOptions, opt),
      select('jackId', 'Pallet jack', (d) => d.palletJacks.map((j) => ({ value: j.id, label: j.assetNo })), opt),
      f('startTime', 'Start time', 'time', req), f('endTime', 'Finish time', 'time', req), notes,
    ],
    defaults: (now) => ({
      date: today(now), runName: '', region: '', driverId: '', vehicleId: '', trailerId: null, jackId: null,
      startTime: '06:00', endTime: '16:00', status: 'planned', notes: '',
    }),
  },
  fatigueEntries: {
    singular: 'work or rest entry',
    fields: [
      select('driverId', 'Driver', driverOptions, req),
      select('kind', 'Activity', ['work', 'rest', 'stationary_rest'], req),
      f('start', 'Start (Brisbane time)', 'datetime', req),
      f('end', 'End (Brisbane time)', 'datetime', { nullable: true, hint: 'Leave blank if this period is still running.' }),
      notes,
    ],
    defaults: (now) => ({ driverId: '', kind: 'work', start: new Date(now).toISOString(), end: null, notes: '' }),
  },
  palletJacks: {
    singular: 'pallet jack',
    fields: [
      f('assetNo', 'Asset number', 'text', req),
      select('kind', 'Type', ['electric', 'manual'], req),
      select('vehicleId', 'Assigned truck', truckOptions, opt),
      select('status', 'Status', ['available', 'fault', 'retired'], req),
      select('chargeState', 'Charging state', ['charged', 'charging', 'needs_charge', 'not_applicable'], req),
      f('nextServiceDate', 'Next service date', 'date', opt), notes,
    ],
    defaults: () => ({
      assetNo: '', kind: 'electric', vehicleId: null, status: 'available', chargeState: 'charged',
      chargeUpdatedAt: null, nextServiceDate: null, notes: '',
    }),
  },
  incidents: {
    singular: 'incident',
    fields: [
      f('occurredAt', 'Occurred (Brisbane time)', 'datetime', req),
      select('type', 'Type', ['collision', 'vehicle_damage', 'stock_damage', 'injury', 'near_miss'], req),
      select('vehicleId', 'Vehicle', vehicleOptions, req),
      select('driverId', 'Driver', driverOptions, opt),
      f('location', 'Location', 'text', { ...req, wide: true }),
      f('description', 'Description', 'textarea', { ...req, wide: true }),
      select('status', 'Status', ['open', 'investigating', 'closed'], req),
      f('cost', 'Cost ($)', 'number', { ...req, min: 0, step: '0.01' }),
      f('actions', 'Corrective actions', 'textarea', { wide: true }),
    ],
    defaults: (now) => ({
      occurredAt: new Date(now).toISOString(), vehicleId: '', driverId: null, type: 'stock_damage',
      location: '', description: '', status: 'open', cost: 0, actions: '',
    }),
  },
  tyres: {
    singular: 'tyre',
    fields: [
      select('vehicleId', 'Vehicle', vehicleOptions, req),
      f('position', 'Position', 'text', req),
      f('serial', 'Serial number'), f('brand', 'Brand'),
      f('fittedDate', 'Fitted date', 'date', req),
      f('treadMm', 'Tread depth (mm)', 'number', { ...req, min: 0, step: '0.1' }),
      f('pressureKpa', 'Pressure (kPa)', 'number', { ...opt, min: 0 }),
      f('inspectedDate', 'Last inspected', 'date', req),
      select('status', 'Status', ['fitted', 'replaced'], req),
    ],
    defaults: (now) => ({
      vehicleId: '', position: '', serial: '', brand: '', fittedDate: today(now),
      treadMm: 0, pressureKpa: null, inspectedDate: today(now), status: 'fitted',
    }),
  },
}

type Values = Record<string, unknown>

function stripMeta<T extends BaseEntity>(r: T): Values {
  const out: Values = { ...r } as unknown as Values
  for (const k of ['id', 'organisationId', 'depotId', 'createdAt', 'updatedAt', 'version', 'deletedAt', 'demo']) delete out[k]
  return out
}

export function RecordForm<K extends StoreName>({
  store, record, initial, onClose,
}: {
  store: K
  record?: FleetData[K]
  initial?: Partial<Draft<FleetData[K]>>
  onClose(): void
}) {
  const { data, service, notify, now } = useApp()
  const def = DEFINITIONS[store] as unknown as Definition<K> | undefined
  if (!def) throw new Error('No editor for ' + store)

  const [original] = useState<Values>(() => record ? stripMeta(record) : { ...def.defaults(service.now()), ...initial })
  const [values, setValues] = useState<Values>(() => {
    const out: Values = {}
    for (const field of def.fields) {
      const v = original[field.key]
      if (field.type === 'checkbox') out[field.key] = Boolean(v)
      else if (field.type === 'datetime') out[field.key] = toLocalInput(typeof v === 'string' ? v : null)
      else out[field.key] = v === null || v === undefined ? '' : String(v)
    }
    return out
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const parsed = (): Values => {
    const out: Values = { ...original }
    for (const field of def.fields) {
      const v = values[field.key]
      if (field.type === 'checkbox') { out[field.key] = Boolean(v); continue }
      const s = typeof v === 'string' ? v.trim() : ''
      if (field.type === 'number') {
        if (!s) {
          if (field.required) throw new Error(`${field.label} is required.`)
          out[field.key] = field.nullable ? null : 0
        } else {
          const n = Number(s)
          if (!Number.isFinite(n)) throw new Error(`${field.label} must be a number.`)
          out[field.key] = n
        }
      } else if (field.type === 'datetime') {
        const previous = original[field.key]
        // Preserve seconds when the user has not changed the displayed minute.
        if (typeof previous === 'string' && toLocalInput(previous) === s) out[field.key] = previous
        else out[field.key] = s ? fromLocalInput(s) : field.nullable ? null : ''
      } else {
        out[field.key] = s === '' && field.nullable ? null : s
      }
      if (field.required && (out[field.key] === '' || out[field.key] == null)) throw new Error(`${field.label} is required.`)
    }
    if (store === 'vehicles') {
      out.registration = String(out.registration).toUpperCase()
      out.fleetNo = String(out.fleetNo).toUpperCase()
      if (out.status === 'off_road' && (!record || (record as FleetData['vehicles']).status !== 'off_road')) out.manualOffRoad = true
    }
    return out
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const out = parsed()
      if (record) {
        // Only send changed fields.
        const patch: Values = {}
        for (const [k, v] of Object.entries(out)) if (JSON.stringify(v) !== JSON.stringify(original[k])) patch[k] = v
        if (Object.keys(patch).length) await service.update(store, record.id, patch as Partial<Draft<FleetData[K]>>, record.version)
      } else {
        await service.create(store, out as Draft<FleetData[K]>)
      }
      notify(`${capitalise(def!.singular)} saved.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!record) return
    if (!window.confirm(`Remove this ${def!.singular}?`)) return
    setBusy(true)
    try {
      await service.archive(store, record.id)
      notify(`${capitalise(def!.singular)} removed.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const assignmentCheck = store === 'assignments' && values.driverId && values.vehicleId
    ? checkAssignment({
      date: String(values.date), driverId: String(values.driverId), vehicleId: String(values.vehicleId),
      trailerId: values.trailerId ? String(values.trailerId) : null, jackId: values.jackId ? String(values.jackId) : null,
      startTime: String(values.startTime), endTime: String(values.endTime),
      status: values.status as FleetData['assignments']['status'],
    }, data, now, record?.id)
    : null

  return (
    <Modal title={`${record ? 'Edit' : 'Add'} ${def.singular}`} onClose={onClose} wide={store === 'vehicles'}>
      <form onSubmit={submit} className="form">
        <div className="form-grid">
          {def.fields.map((field) => {
            const id = 'field-' + field.key
            const value = values[field.key]
            const set = (v: unknown) => setValues((old) => {
              const next = { ...old, [field.key]: v }
              if (!record && field.key === 'vehicleId' && (store === 'serviceRecords' || store === 'fuelEntries')) {
                const vch = data.vehicles.find((x) => x.id === v)
                if (vch) next.odometerKm = String(vch.odometerKm)
              }
              if (store === 'vehicles' && field.key === 'kind' && v === 'prime_mover') next.requiredLicence = 'HC'
              if (store === 'palletJacks' && field.key === 'kind') next.chargeState = v === 'manual' ? 'not_applicable' : old.chargeState === 'not_applicable' ? 'charged' : old.chargeState
              return next
            })
            let input: ReactNode
            if (field.type === 'checkbox') {
              return (
                <div className="field field--check" key={field.key}>
                  <label htmlFor={id}><input id={id} type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked)} /> {field.label}</label>
                  {field.hint && <span className="hint">{field.hint}</span>}
                </div>
              )
            }
            if (field.type === 'select') {
              const options = typeof field.options === 'function'
                ? field.options(data)
                : (field.options ?? []).map((o) => ({ value: o, label: label(o) }))
              input = (
                <select id={id} value={String(value ?? '')} required={field.required} onChange={(e) => set(e.target.value)}>
                  {(field.nullable || !value) && <option value="">{field.nullable ? 'None' : 'Choose…'}</option>}
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              )
            } else if (field.type === 'textarea') {
              input = <textarea id={id} rows={3} value={String(value ?? '')} required={field.required} onChange={(e) => set(e.target.value)} />
            } else {
              input = (
                <input
                  id={id} type={field.type === 'datetime' ? 'datetime-local' : field.type ?? 'text'}
                  value={String(value ?? '')} required={field.required} min={field.min} max={field.max}
                  step={field.step ?? (field.type === 'number' ? 'any' : undefined)}
                  onChange={(e) => set(e.target.value)}
                />
              )
            }
            return (
              <div className={`field ${field.wide ? 'field--wide' : ''}`} key={field.key}>
                <label htmlFor={id}>{field.label}{field.required ? ' *' : ''}</label>
                {input}
                {field.hint && <span className="hint">{field.hint}</span>}
              </div>
            )
          })}
        </div>
        {assignmentCheck && (assignmentCheck.errors.length > 0 || assignmentCheck.warnings.length > 0) && (
          <div className={'notice ' + (assignmentCheck.errors.length ? 'notice--critical' : 'notice--warning')}>
            <ul>{[...assignmentCheck.errors, ...assignmentCheck.warnings].map((m) => <li key={m}>{m}</li>)}</ul>
          </div>
        )}
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <div className="form__actions">
          {record && <button type="button" className="btn btn--danger" disabled={busy} onClick={remove}>Remove</button>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  )
}

function capitalise(s: string) { return s.charAt(0).toUpperCase() + s.slice(1) }

export interface Column<T> {
  title: string
  render(row: T): ReactNode
  /** Text used for searching. */
  search?: (row: T) => string
}

export function Lookup() {
  const { data } = useApp()
  return useLookups(data)
}

export function makeLookups(data: FleetSnapshot) {
  const vehicles = new Map(data.vehicles.map((v) => [v.id, v]))
  const drivers = new Map(data.drivers.map((d) => [d.id, d]))
  return {
    vehicle: (id: string | null) => id ? vehicleName(vehicles.get(id)) : '—',
    truck: (id: string | null) => id ? vehicles.get(id)?.fleetNo ?? id : '—',
    driver: (id: string | null) => id ? drivers.get(id)?.name ?? id : '—',
  }
}
export function useLookups(data: FleetSnapshot) {
  return useMemo(() => makeLookups(data), [data])
}
export function useNames() {
  const { data } = useApp()
  return useLookups(data)
}

export interface EditorState<K extends StoreName> {
  record?: FleetData[K]
  initial?: Partial<Draft<FleetData[K]>>
}

/** Searchable, paginated table with add and edit actions. */
export function RecordTable<K extends StoreName>({
  store, rows, columns, filter, addLabel, initial, editable = true, empty = 'No records yet.', limit = 25,
}: {
  store: K
  rows: FleetData[K][]
  columns: Column<FleetData[K]>[]
  filter?: (r: FleetData[K]) => boolean
  addLabel?: string
  initial?: Partial<Draft<FleetData[K]>>
  editable?: boolean
  empty?: string
  limit?: number
}) {
  const [query, setQuery] = useState('')
  const [limitNow, setLimit] = useState(limit)
  const [editor, setEditor] = useState<EditorState<K> | null>(null)
  const { data } = useApp()

  const nameIndex = useMemo(() => {
    const m = new Map<string, string>()
    for (const v of data.vehicles) m.set(v.id, vehicleName(v))
    for (const d of data.drivers) m.set(d.id, d.name)
    for (const a of data.palletAccounts) m.set(a.id, a.name)
    return m
  }, [data])

  const q = query.trim().toLowerCase()
  const filtered = rows.filter((r) => {
    if (filter && !filter(r)) return false
    if (!q) return true
    return Object.entries(r).some(([k, v]) => {
      if (['organisationId', 'depotId', 'createdAt', 'updatedAt', 'deletedAt', 'version', 'demo'].includes(k)) return false
      if (typeof v !== 'string' && typeof v !== 'number') return false
      const s = String(v)
      return (typeof v === 'string' && (nameIndex.get(s)?.toLowerCase().includes(q) ?? false)) ||
        (k !== 'id' && s.toLowerCase().includes(q))
    })
  })

  return (
    <div className="records">
      <div className="toolbar">
        <input className="search" type="search" aria-label={`Search ${DEFINITIONS[store]?.singular ?? 'records'} records`} placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="muted small">{filtered.length} record{filtered.length === 1 ? '' : 's'}</span>
        <span className="spacer" />
        {editable && <button type="button" className="btn btn--primary" onClick={() => setEditor(initial ? { initial } : {})}>{addLabel ?? `Add ${DEFINITIONS[store]?.singular ?? 'record'}`}</button>}
      </div>
      {filtered.length === 0 ? <Empty>{q ? 'No matching records.' : empty}</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr>{columns.map((c) => <th key={c.title} scope="col">{c.title}</th>)}{editable && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {filtered.slice(0, limitNow).map((r) => (
                <tr key={r.id}>
                  {columns.map((c) => <td key={c.title} data-label={c.title}>{c.render(r)}</td>)}
                  {editable && <td className="table__actions"><button type="button" className="btn btn--small" onClick={() => setEditor({ record: r })} aria-label={`Edit ${DEFINITIONS[store]?.singular ?? 'record'}`}>Edit</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > limitNow && <button type="button" className="btn" onClick={() => setLimit((n) => n + limit)}>Show more ({filtered.length - limitNow} remaining)</button>}
      {editor && <RecordForm store={store} {...editor} onClose={() => setEditor(null)} />}
    </div>
  )
}

export function DateCell({ value, now }: { value: string | null; now: number }) {
  if (!value) return <span className="muted">—</span>
  const t = today(now)
  const days = Math.round((Date.parse(value) - Date.parse(t)) / 86400_000)
  return <span className={days < 0 ? 'text-critical' : days <= 30 ? 'text-warning' : ''}>{formatDate(value)}{days < 0 && <> <Badge value="overdue" /></>}</span>
}

export function Amount({ value }: { value: number }) { return <>{money(value)}</> }
export function Km({ value }: { value: number | null }) { return <>{value === null ? '—' : num(value) + ' km'}</> }
