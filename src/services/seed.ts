import { DEFAULT_DEPOT, DEFAULT_ORG, emptySnapshot, STORES } from '../domain/types'
import type {
  BaseEntity, Draft, FleetData, FleetSnapshot, StoreName, Vehicle, Defect,
} from '../domain/types'
import { HOUR, MINUTE, addDays, today } from '../domain/time'
import { PRESTART_ITEMS } from '../domain/operations'
import { DEMO_PLACES, demoDriverId, demoTruckId } from './simulator'

/** Entirely fictional fleet data. Names, registrations and transactions are invented. */
export function createDemoData(now = Date.now()): FleetSnapshot {
  const data = emptySnapshot()
  const t = today(now)
  const iso = (ms: number) => new Date(ms).toISOString()
  let counter = 0

  function add<K extends StoreName>(store: K, draft: Draft<FleetData[K]>, id?: string): FleetData[K] {
    const base: BaseEntity = {
      id: id ?? `demo-${store}-${++counter}`, organisationId: DEFAULT_ORG, depotId: DEFAULT_DEPOT,
      createdAt: iso(now - 60 * 24 * HOUR), updatedAt: iso(now), version: 1, deletedAt: null, demo: true,
    }
    const rec = { ...draft, ...base } as unknown as FleetData[K]
    ;(data[store] as FleetData[K][]).push(rec)
    return rec
  }

  const models: [Vehicle['kind'], string, string][] = [
    ['rigid', 'Isuzu', 'FVR 165-300'], ['rigid', 'Hino', 'FG 1628'], ['prime_mover', 'Kenworth', 'K200'],
    ['rigid', 'Isuzu', 'FYH 300-350'], ['rigid', 'Hino', 'FM 2628'], ['prime_mover', 'Volvo', 'FH16'],
    ['rigid', 'Isuzu', 'FRR 110-240'], ['rigid', 'Mercedes-Benz', 'Actros 2653'], ['rigid', 'Hino', 'FG 1628'],
    ['prime_mover', 'Scania', 'R540'], ['rigid', 'Isuzu', 'FVM 1400'], ['rigid', 'Hino', 'FC 1022'],
    ['rigid', 'Isuzu', 'FVZ 240-300'], ['rigid', 'Hino', 'FM 2628'], ['rigid', 'Isuzu', 'FVR 165-300'],
  ]

  models.forEach(([kind, make, model], i) => {
    const odo = 68000 + i * 13750
    let nextServiceDate = addDays(t, 35 + i * 5)
    let nextServiceKm = odo + 3500 + i * 450
    if (i === 1) nextServiceDate = addDays(t, -4)
    if (i === 3) nextServiceKm = odo - 650
    if (i === 4) nextServiceKm = odo + 420
    if (i === 6) nextServiceDate = addDays(t, 6)
    if (i === 9) nextServiceDate = addDays(t, 18)
    const off = i === 13 || i === 14
    add('vehicles', {
      fleetNo: `T${String(i + 1).padStart(2, '0')}`, kind,
      registration: `DEMO${String(101 + i)}`, regoState: 'QLD', make, model, year: 2017 + (i % 8),
      vin: '', body: kind === 'prime_mover' ? 'Prime mover' : 'Curtainsider',
      requiredLicence: kind === 'prime_mover' ? 'HC' : 'HR',
      status: off ? 'off_road' : 'active', manualOffRoad: i === 14,
      offRoadReason: i === 13 ? 'Air leak on rear brake line' : i === 14 ? 'Booked in for scheduled clutch replacement' : '',
      odometerKm: odo, maxMassKg: kind === 'prime_mover' ? 23000 : 26000,
      gcmKg: kind === 'prime_mover' ? 60000 : 35000, heightM: 4.1,
      palletCapacity: kind === 'prime_mover' ? 0 : i % 3 === 0 ? 14 : 18,
      regoExpiry: addDays(t, i === 0 ? 12 : i === 8 ? -2 : 60 + i * 13),
      coiExpiry: addDays(t, i === 5 ? 23 : 80 + i * 11),
      insuranceExpiry: addDays(t, 150), nextServiceDate, nextServiceKm,
      notes: 'Demo vehicle — fictional registration and details.',
    }, demoTruckId(i))
  })

  for (let i = 0; i < 6; i++) {
    add('vehicles', {
      fleetNo: `TR${String(i + 1).padStart(2, '0')}`, kind: 'trailer', registration: `DEMOTR${i + 1}`,
      regoState: 'QLD', make: i % 2 ? 'Vawdrey' : 'Maxi-Trans', model: 'Curtainside semi', year: 2018 + i,
      vin: '', body: 'Semi trailer', requiredLicence: 'HC', status: 'active', manualOffRoad: false,
      offRoadReason: '', odometerKm: 0, maxMassKg: 42000, gcmKg: null, heightM: 4.3, palletCapacity: 22,
      regoExpiry: addDays(t, i === 4 ? 27 : 120 + i * 20), coiExpiry: addDays(t, 100 + i * 15),
      insuranceExpiry: addDays(t, 150), nextServiceDate: addDays(t, i === 2 ? 9 : 70 + i * 8),
      nextServiceKm: null, notes: 'Demo trailer.',
    }, `trailer-${i + 1}`)
  }

  const names = [
    'Alex Morgan', 'Sam Taylor', 'Jordan Lee', 'Casey Wilson', 'Riley Chen', 'Morgan Patel',
    'Jamie Brooks', 'Taylor Nguyen', 'Drew Campbell', 'Avery Singh', 'Charlie Martin', 'Quinn Harris',
    'Reese Walker', 'Dakota Brown', 'Elliot Fraser', 'Skye Cooper', 'Harper Reid', 'Finley Scott',
    'Logan Murphy', 'Blake Turner',
  ]
  names.forEach((name, i) => {
    add('drivers', {
      name, employment: i >= 15 ? (i % 2 ? 'agency' : 'casual') : i % 6 === 5 ? 'casual' : 'permanent',
      phone: '', licenceClass: i % 3 === 2 || i === 5 || i === 9 ? 'HC' : i === 18 ? 'MC' : 'HR',
      licenceState: i === 3 ? 'NSW' : 'QLD',
      licenceExpiry: addDays(t, i === 7 ? 9 : i === 16 ? -6 : 120 + i * 30),
      licenceConditions: i === 2 ? 'Corrective lenses' : '',
      fatiguePlan: i === 9 ? 'ach' : 'standard',
      accreditationExpiry: i === 9 ? addDays(t, 20) : null,
      status: i === 17 ? 'leave' : i === 19 ? 'inactive' : 'available',
      notes: 'Demo driver — fictional person.',
    }, demoDriverId(i))
  })
  // Ensure all active prime mover drivers hold HC.
  for (const i of [2, 5, 9]) {
    const d = data.drivers[i]
    if (d) d.licenceClass = 'HC'
  }

  // Fatigue timeline: build backwards from now so the demo is meaningful at any time of day.
  const minuteNow = Math.floor(now / MINUTE) * MINUTE
  for (let i = 0; i < 20; i++) {
    const d = data.drivers[i]
    if (!d || d.status !== 'available') continue
    const id = d.id
    let cursor = minuteNow
    // Today's shift, listed from most recent backwards.
    type P = [FleetData['fatigueEntries']['kind'], number]
    let shift: P[]
    if (i === 6) {
      shift = [['work', 4.2], ['stationary_rest', 0.5], ['work', 4], ['stationary_rest', 0.5], ['work', 4.3]]
      // Insert a longer rest pattern below if needed.
    } else if (i === 2) {
      shift = [['work', 2], ['stationary_rest', 0.5], ['work', 4.5], ['stationary_rest', 0.5], ['work', 4.8]]
      // total 11.3 h over 12.3 h
    } else if (i === 10) {
      shift = [['work', 5.0], ['stationary_rest', 0.5], ['work', 1]]
    } else if (i === 13 || i === 14 || i >= 15) {
      shift = [['stationary_rest', 10]]
    } else {
      const worked = 1 + (i % 3) * 0.5
      shift = [['work', worked], ['rest', 0.5], ['work', 2]]
    }
    const addEntry = (kind: P[0], hours: number, open = false) => {
      const start = cursor - Math.round(hours * 60) * MINUTE
      add('fatigueEntries', { driverId: id, kind, start: iso(start), end: open ? null : iso(cursor), notes: '' })
      cursor = start
    }
    shift.forEach(([kind, hours], k) => addEntry(kind, hours, k === 0))

    // Previous days: alternate overnight rest and daytime shifts, with weekly days off.
    for (let day = 1; day <= 14; day++) {
      if (day === 5 || day === 12) {
        addEntry('stationary_rest', 24)
      } else {
        addEntry('stationary_rest', 15)
        addEntry('work', 4)
        addEntry('rest', 1)
        addEntry('work', 4)
      }
    }
  }

  // Pallet jacks
  for (let i = 0; i < 17; i++) {
    add('palletJacks', {
      assetNo: `PJ${String(i + 1).padStart(2, '0')}`, kind: i < 15 ? 'electric' : 'manual',
      vehicleId: i < 15 ? demoTruckId(i) : null,
      status: i === 16 ? 'fault' : 'available',
      chargeState: i >= 15 ? 'not_applicable' : i === 4 || i === 13 ? 'needs_charge' : i === 14 ? 'charging' : 'charged',
      chargeUpdatedAt: iso(now - 3 * HOUR),
      nextServiceDate: addDays(t, i === 8 ? -3 : 45 + i * 4),
      notes: i === 16 ? 'Demo: damaged hydraulic handle' : '',
    }, `jack-${i + 1}`)
  }

  // Assignments
  for (let i = 0; i < 13; i++) {
    const v = data.vehicles[i]
    const p = DEMO_PLACES[i]
    if (!v || !p) continue
    const trailerNo = i === 2 ? 1 : i === 5 ? 2 : i === 9 ? 3 : 0
    add('assignments', {
      date: t, runName: `Run ${String(i + 1).padStart(2, '0')} – ${p.region}`, region: p.region,
      driverId: demoDriverId(i), vehicleId: v.id, trailerId: trailerNo ? `trailer-${trailerNo}` : null,
      jackId: `jack-${i + 1}`, startTime: '05:00', endTime: '17:30',
      status: 'active', notes: '',
    }, `assignment-${i + 1}`)
  }
  // Keep seeded shifts within the usual length.
  for (const a of data.assignments) a.endTime = '16:30'

  for (let i = 0; i < 13; i++) {
    const v = data.vehicles[i]
    if (!v) continue
    add('preStartChecks', {
      vehicleId: v.id, trailerId: data.assignments[i]?.trailerId ?? null, driverId: demoDriverId(i),
      checkedAt: iso(now - (3 + i * 0.1) * HOUR), odometerKm: v.odometerKm,
      items: PRESTART_ITEMS.map((it) => ({
        ...it,
        result: (i === 3 && it.key === 'lights') || (i === 7 && it.key === 'tailgate')
          ? 'fail' : it.key === 'coupling' && v.kind === 'rigid' ? 'na' : 'pass',
      })),
      result: i === 3 || i === 7 ? 'fail' : 'pass', notes: '',
    }, `prestart-${i + 1}`)
  }

  function defect(
    i: number, category: string, severity: Defect['severity'], description: string,
    status: Defect['status'], daysAgo: number, preStartId: string | null = null, cost = 0,
  ) {
    const reported = now - daysAgo * 24 * HOUR
    const history: Defect['history'] = [{ at: iso(reported), status: 'open', by: names[i] ?? 'Demo driver', note: 'Defect reported' }]
    if (status !== 'open') history.push({ at: iso(reported + HOUR), status: 'in_repair', by: 'Demo workshop', note: 'Repair started' })
    if (status === 'awaiting_signoff' || status === 'closed') history.push({ at: iso(reported + 1.5 * HOUR), status: 'awaiting_signoff', by: 'Demo workshop', note: 'Repair completed' })
    if (status === 'closed') history.push({ at: iso(reported + 2 * HOUR), status: 'closed', by: 'Demo manager', note: 'Checked and returned to service' })
    const repaired = status === 'awaiting_signoff' || status === 'closed'
    const id = `defect-${data.defects.length + 1}`
    add('defects', {
      vehicleId: demoTruckId(i), driverId: demoDriverId(i), preStartId, category, severity, description,
      reportedAt: iso(reported), status,
      repairNotes: repaired ? 'Replaced faulty component and tested' : '',
      repairedBy: repaired ? 'Demo workshop' : '',
      repairedAt: repaired ? iso(reported + 1.5 * HOUR) : null,
      signedOffBy: status === 'closed' ? 'Demo manager' : '',
      signedOffAt: status === 'closed' ? iso(reported + 2 * HOUR) : null,
      signoffNotes: status === 'closed' ? 'Checked and returned to service' : '',
      cost, history,
    }, id)
    if (status === 'closed' && cost > 0) {
      const v = data.vehicles[i]
      add('serviceRecords', {
        vehicleId: demoTruckId(i), type: 'repair', date: today(reported + 2 * HOUR), odometerKm: v?.odometerKm ?? 0,
        description: 'Replaced faulty component and tested', workshop: 'Demo workshop',
        partsCost: 0, labourCost: cost, nextDueDate: null, nextDueKm: null, defectId: id,
      })
    }
  }
  defect(13, 'Brakes, air pressure and air lines', 'critical', 'Air leak on rear brake line', 'in_repair', 0.3)
  defect(3, 'Lights, indicators and reflectors', 'minor', 'Left rear marker lamp not working', 'open', 0.15, 'prestart-4')
  defect(7, 'Tail lift and steps', 'minor', 'Tail lift platform latch sticking', 'awaiting_signoff', 0.2, 'prestart-8', 180)
  defect(0, 'Engine fluids, leaks and windscreen', 'minor', 'Windscreen chip outside driver view', 'open', 2)
  defect(5, 'Tyres, wheels and wheel nuts', 'major', 'Damaged steer tyre sidewall', 'closed', 5, null, 740)
  defect(10, 'Curtains, doors, straps and load restraint', 'minor', 'Two worn ratchet straps', 'closed', 9, null, 120)

  // Services and fuel
  for (let i = 0; i < 15; i++) {
    const v = data.vehicles[i]
    if (!v) continue
    add('serviceRecords', {
      vehicleId: v.id, type: 'scheduled', date: addDays(t, -45 - (i % 10)), odometerKm: v.odometerKm - 9000,
      description: 'Periodic service: oil, filters, brakes and safety inspection', workshop: 'Demo Eagle Farm workshop',
      partsCost: 480 + (i % 4) * 95, labourCost: 320 + (i % 3) * 80,
      nextDueDate: v.nextServiceDate, nextDueKm: v.nextServiceKm, defectId: null,
    })
    if (i % 3 === 0) {
      add('serviceRecords', {
        vehicleId: v.id, type: 'tyres', date: addDays(t, -15 - i), odometerKm: v.odometerKm - 2200,
        description: 'Rotate drive tyres and replace one steer tyre', workshop: 'Demo Mobile Tyres',
        partsCost: 890, labourCost: 110, nextDueDate: null, nextDueKm: null, defectId: null,
      })
    }
    let odo = v.odometerKm - 6 * (520 + i * 12)
    const consumption = (v.kind === 'prime_mover' ? 43 : 29) + (i % 4) * 1.3
    for (let k = 0; k < 7; k++) {
      const dist = 520 + i * 12
      if (k > 0) odo += dist
      const litres = Math.round((k === 0 ? 180 : (dist * consumption) / 100) * 10) / 10
      const price = 1.86 + ((i + k) % 5) * 0.025
      add('fuelEntries', {
        vehicleId: v.id, driverId: demoDriverId(i), date: addDays(t, -((6 - k) * 4) - (i % 3)),
        odometerKm: odo, fuelType: 'diesel', litres, cost: Math.round(litres * price * 100) / 100,
        fullTank: true, station: k % 2 ? 'Demo depot bowser' : 'Demo highway stop', notes: '',
      })
    }
    if (i % 2 === 0) {
      add('fuelEntries', {
        vehicleId: v.id, driverId: demoDriverId(i), date: addDays(t, -7), odometerKm: v.odometerKm - 300,
        fuelType: 'adblue', litres: 20, cost: 32, fullTank: false, station: 'Demo depot bowser', notes: '',
      })
    }
    add('expenses', {
      vehicleId: v.id, date: addDays(t, -3 - (i % 8)), category: 'tolls',
      amount: 18 + (i % 6) * 7.5, description: 'Demo toll account',
    })
    for (const [j, position] of ['Steer left', 'Steer right', 'Drive axle 1 left', 'Drive axle 1 right'].entries()) {
      add('tyres', {
        vehicleId: v.id, position, serial: `DEMO-TY-${i + 1}-${j + 1}`, brand: j % 2 ? 'Bridgestone' : 'Michelin',
        fittedDate: addDays(t, -120 - i * 3), treadMm: i === 8 && j === 0 ? 1.3 : 5 + ((i + j) % 6),
        pressureKpa: 760, inspectedDate: addDays(t, -2), status: 'fitted',
      })
    }
  }
  for (let i = 0; i < 6; i++) {
    const tr = data.vehicles[15 + i]
    if (!tr) continue
    add('serviceRecords', {
      vehicleId: tr.id, type: 'scheduled', date: addDays(t, -60), odometerKm: 0,
      description: 'Trailer brake, suspension and curtain inspection', workshop: 'Demo Eagle Farm workshop',
      partsCost: 120, labourCost: 280, nextDueDate: tr.nextServiceDate, nextDueKm: null, defectId: null,
    })
  }

  const accounts = [
    add('palletAccounts', {
      provider: 'CHEP', name: 'Eagle Farm CHEP account', accountNumber: 'DEMO-CHEP-01', openingBalance: 320,
      dailyHireRate: 0.12, lastStatementBalance: 338, lastStatementDate: addDays(t, -1), notes: 'Demo account and estimated demo hire rate.',
    }, 'pallet-chep'),
    add('palletAccounts', {
      provider: 'Loscam', name: 'Eagle Farm Loscam account', accountNumber: 'DEMO-LOS-01', openingBalance: 145,
      dailyHireRate: 0.11, lastStatementBalance: null, lastStatementDate: null, notes: 'Demo account and estimated demo hire rate.',
    }, 'pallet-loscam'),
    add('palletAccounts', {
      provider: 'Plain', name: 'Depot plain pallets', accountNumber: '', openingBalance: 60,
      dailyHireRate: 0, lastStatementBalance: null, lastStatementDate: null, notes: 'Owned plain pallets.',
    }, 'pallet-plain'),
  ]
  for (let i = 0; i < 24; i++) {
    const a = accounts[i % 3 === 2 ? 1 : i % 7 === 6 ? 2 : 0]
    if (!a) continue
    const p = DEMO_PLACES[i % DEMO_PLACES.length]
    const inbound = i % 4 === 0
    add('palletMovements', {
      accountId: a.id, date: addDays(t, -(i % 10)),
      type: inbound ? 'received' : i % 8 === 7 ? 'returned' : 'transferred',
      quantity: inbound ? 16 + (i % 3) * 4 : 4 + (i % 6) * 2,
      counterparty: inbound ? 'Demo beverage supplier' : i % 8 === 7 ? `${a.provider} depot` : p?.name ?? 'Demo store',
      vehicleId: inbound ? null : demoTruckId(i % 13),
      docket: `DEMO-DKT-${2001 + i}`,
      confirmed: !(i === 1 || i === 5 || i === 10),
      notes: '',
    })
  }
  const loscam = accounts[1]
  if (loscam) {
    let bal = loscam.openingBalance
    for (const m of data.palletMovements) {
      if (m.accountId !== loscam.id || !m.confirmed) continue
      bal += m.type === 'received' ? m.quantity : -m.quantity
    }
    loscam.lastStatementBalance = bal
    loscam.lastStatementDate = addDays(t, -1)
  }
  add('palletMovements', {
    accountId: 'pallet-plain', date: addDays(t, -2), type: 'adjustment', quantity: -3,
    counterparty: 'Eagle Farm depot', vehicleId: null, docket: '', confirmed: true, notes: 'Broken plain pallets discarded',
  })

  add('incidents', {
    occurredAt: iso(now - 4 * 24 * HOUR), vehicleId: demoTruckId(2), driverId: demoDriverId(2),
    type: 'stock_damage', location: 'Demo store – Southport QLD',
    description: 'Demo: one pallet shifted during unloading; 6 cartons of bottles broken.',
    status: 'investigating', cost: 240, actions: 'Review wrapping and glass-breakage clean-up with store.',
  })
  add('incidents', {
    occurredAt: iso(now - 18 * 24 * HOUR), vehicleId: demoTruckId(6), driverId: demoDriverId(6),
    type: 'near_miss', location: 'Demo depot yard',
    description: 'Demo: pedestrian entered reversing area; driver stopped.',
    status: 'closed', cost: 0, actions: 'Toolbox talk and refreshed yard markings.',
  })

  // Keep generated records chronological for storage readability.
  data.fatigueEntries.sort((a, b) => a.start.localeCompare(b.start))
  for (const s of STORES) {
    if (!data[s]) throw new Error(`Missing seed store ${s}`)
  }
  return data
}
