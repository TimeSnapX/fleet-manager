export type ID = string
/** Calendar date in Australia/Brisbane, YYYY-MM-DD. */
export type DateOnly = string

export const LICENCE_CLASSES = ['LR', 'MR', 'HR', 'HC', 'MC'] as const
export type LicenceClass = (typeof LICENCE_CLASSES)[number]

export const DEFAULT_DEPOT = 'eagle-farm'
export const DEFAULT_ORG = 'fleet-manager'

/** Metadata shared by every stored record, prepared for later backend sync. */
export interface BaseEntity {
  id: ID
  organisationId: ID
  depotId: ID
  createdAt: string
  updatedAt: string
  version: number
  deletedAt: string | null
  demo: boolean
}

export interface Vehicle extends BaseEntity {
  fleetNo: string
  kind: 'rigid' | 'prime_mover' | 'trailer'
  registration: string
  regoState: 'QLD' | 'NSW' | 'VIC' | 'SA' | 'WA' | 'TAS' | 'NT' | 'ACT'
  make: string
  model: string
  year: number | null
  vin: string
  body: string
  requiredLicence: LicenceClass
  status: 'active' | 'off_road' | 'retired'
  /** Off-road independently of any defect, for example a manual workshop booking. */
  manualOffRoad: boolean
  offRoadReason: string
  odometerKm: number
  /** GVM for trucks, ATM for trailers. */
  maxMassKg: number | null
  gcmKg: number | null
  heightM: number | null
  palletCapacity: number | null
  regoExpiry: DateOnly | null
  coiExpiry: DateOnly | null
  insuranceExpiry: DateOnly | null
  nextServiceDate: DateOnly | null
  nextServiceKm: number | null
  notes: string
}

export interface Driver extends BaseEntity {
  name: string
  employment: 'permanent' | 'casual' | 'agency'
  phone: string
  licenceClass: LicenceClass
  licenceState: Vehicle['regoState']
  licenceExpiry: DateOnly
  licenceConditions: string
  fatiguePlan: 'standard' | 'bfm' | 'ach'
  accreditationExpiry: DateOnly | null
  status: 'available' | 'leave' | 'inactive'
  notes: string
}

export type CheckResult = 'pass' | 'fail' | 'na'
export interface CheckItem {
  key: string
  label: string
  result: CheckResult
}

export interface PreStartCheck extends BaseEntity {
  vehicleId: ID
  trailerId: ID | null
  driverId: ID
  checkedAt: string
  odometerKm: number
  items: CheckItem[]
  result: 'pass' | 'fail'
  notes: string
}

export interface Defect extends BaseEntity {
  vehicleId: ID
  driverId: ID | null
  preStartId: ID | null
  category: string
  severity: 'minor' | 'major' | 'critical'
  description: string
  reportedAt: string
  status: 'open' | 'in_repair' | 'awaiting_signoff' | 'closed'
  repairNotes: string
  repairedBy: string
  repairedAt: string | null
  signedOffBy: string
  signedOffAt: string | null
  signoffNotes: string
  cost: number
  history: { at: string; status: Defect['status']; by: string; note: string }[]
}

export interface ServiceRecord extends BaseEntity {
  vehicleId: ID
  type: 'scheduled' | 'repair' | 'inspection' | 'tyres'
  date: DateOnly
  odometerKm: number
  description: string
  workshop: string
  partsCost: number
  labourCost: number
  nextDueDate: DateOnly | null
  nextDueKm: number | null
  defectId: ID | null
}

export interface FuelEntry extends BaseEntity {
  vehicleId: ID
  driverId: ID | null
  date: DateOnly
  odometerKm: number
  fuelType: 'diesel' | 'adblue'
  litres: number
  cost: number
  fullTank: boolean
  station: string
  notes: string
}

export interface Expense extends BaseEntity {
  vehicleId: ID | null
  date: DateOnly
  category: 'registration' | 'insurance' | 'tolls' | 'tyres' | 'other'
  amount: number
  description: string
}

export type PalletProvider = 'CHEP' | 'Loscam' | 'Plain'
export interface PalletAccount extends BaseEntity {
  provider: PalletProvider
  name: string
  accountNumber: string
  openingBalance: number
  /** Estimated daily hire per pallet, AUD. Zero for plain pallets. */
  dailyHireRate: number
  lastStatementBalance: number | null
  lastStatementDate: DateOnly | null
  notes: string
}

/**
 * Ledger of pallets for which the operator is responsible.
 * received: onto the account; transferred: to a customer; returned: back to the pallet provider.
 */
export interface PalletMovement extends BaseEntity {
  accountId: ID
  date: DateOnly
  type: 'received' | 'transferred' | 'returned' | 'adjustment'
  quantity: number
  counterparty: string
  vehicleId: ID | null
  docket: string
  confirmed: boolean
  notes: string
}

export interface Assignment extends BaseEntity {
  date: DateOnly
  runName: string
  region: string
  driverId: ID
  vehicleId: ID
  trailerId: ID | null
  jackId: ID | null
  startTime: string
  endTime: string
  status: 'planned' | 'active' | 'completed' | 'cancelled'
  notes: string
}

export interface FatigueEntry extends BaseEntity {
  driverId: ID
  kind: 'work' | 'rest' | 'stationary_rest'
  start: string
  /** Null while the period is still running. */
  end: string | null
  notes: string
}

export interface PalletJack extends BaseEntity {
  assetNo: string
  kind: 'electric' | 'manual'
  vehicleId: ID | null
  status: 'available' | 'fault' | 'retired'
  chargeState: 'charged' | 'charging' | 'needs_charge' | 'not_applicable'
  chargeUpdatedAt: string | null
  nextServiceDate: DateOnly | null
  notes: string
}

export interface Incident extends BaseEntity {
  occurredAt: string
  vehicleId: ID
  driverId: ID | null
  type: 'collision' | 'vehicle_damage' | 'stock_damage' | 'injury' | 'near_miss'
  location: string
  description: string
  status: 'open' | 'investigating' | 'closed'
  cost: number
  actions: string
}

export interface Tyre extends BaseEntity {
  vehicleId: ID
  position: string
  serial: string
  brand: string
  fittedDate: DateOnly
  treadMm: number
  pressureKpa: number | null
  inspectedDate: DateOnly
  status: 'fitted' | 'replaced'
}

export interface FleetData {
  vehicles: Vehicle
  drivers: Driver
  preStartChecks: PreStartCheck
  defects: Defect
  serviceRecords: ServiceRecord
  fuelEntries: FuelEntry
  expenses: Expense
  palletAccounts: PalletAccount
  palletMovements: PalletMovement
  assignments: Assignment
  fatigueEntries: FatigueEntry
  palletJacks: PalletJack
  incidents: Incident
  tyres: Tyre
}
export type StoreName = keyof FleetData

export const STORES: readonly StoreName[] = [
  'vehicles', 'drivers', 'preStartChecks', 'defects', 'serviceRecords', 'fuelEntries', 'expenses',
  'palletAccounts', 'palletMovements', 'assignments', 'fatigueEntries', 'palletJacks', 'incidents', 'tyres',
]

export type FleetSnapshot = { [K in StoreName]: FleetData[K][] }
export type Draft<T extends BaseEntity> = Omit<T, keyof BaseEntity>

export function emptySnapshot(): FleetSnapshot {
  return {
    vehicles: [], drivers: [], preStartChecks: [], defects: [], serviceRecords: [], fuelEntries: [],
    expenses: [], palletAccounts: [], palletMovements: [], assignments: [], fatigueEntries: [],
    palletJacks: [], incidents: [], tyres: [],
  }
}
