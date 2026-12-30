import { useState } from 'react'
import { useApp } from '../app/AppContext'
import { addDays, formatDate, label, money, num, today } from '../domain/time'
import { fuelStats } from '../domain/operations'
import { Badge, PageHeader, Panel, Stat, csv, download } from '../ui/common'
import { RecordTable, useNames } from '../ui/records'

export function FuelPage() {
  const { data, now } = useApp()
  const names = useNames()
  const [period, setPeriod] = useState('all')
  const [vehicle, setVehicle] = useState('')
  const [tab, setTab] = useState<'summary' | 'fuel' | 'expenses'>('summary')
  const from = period === 'all' ? '' : addDays(today(now), -Number(period) + 1)
  const within = (r: { date: string; vehicleId: string | null }) => (!from || r.date >= from) && (!vehicle || r.vehicleId === vehicle)
  const fuel = data.fuelEntries.filter(within)
  const services = data.serviceRecords.filter(within)
  const expenses = data.expenses.filter(within)

  const rows = data.vehicles.filter((v) => v.status !== 'retired' && (!vehicle || v.id === vehicle)).map((v) => {
    const f = fuelStats(v.id, fuel)
    const maintenance = services.filter((s) => s.vehicleId === v.id).reduce((s, r) => s + r.partsCost + r.labourCost, 0)
    const other = expenses.filter((e) => e.vehicleId === v.id).reduce((s, e) => s + e.amount, 0)
    return { v, f, maintenance, other, total: f.fuelCost + maintenance + other }
  }).filter((r) => r.v.kind !== 'trailer' || r.total > 0)

  const fuelCost = fuel.reduce((s, f) => s + f.cost, 0)
  const maintenance = services.reduce((s, r) => s + r.partsCost + r.labourCost, 0)
  const other = expenses.reduce((s, e) => s + e.amount, 0)
  const distance = rows.reduce((s, r) => s + r.f.distanceKm, 0)
  const measured = rows.reduce((s, r) => s + r.f.measuredLitres, 0)
  const litres = fuel.filter((f) => f.fuelType === 'diesel').reduce((s, f) => s + f.litres, 0)
  const max = Math.max(1, ...rows.map((r) => r.total))

  return (
    <div className="page">
      <PageHeader title="Fuel and costs" subtitle="Diesel consumption, AdBlue, maintenance and other costs by vehicle.">
        <select aria-label="Cost period" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="all">All recorded</option>
        </select>
        <select aria-label="Filter costs by vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
          <option value="">All vehicles</option>
          {data.vehicles.map((v) => <option key={v.id} value={v.id}>{names.vehicle(v.id)}</option>)}
        </select>
        <button type="button" className="btn" onClick={() => download('fleet-costs-' + today(now) + '.csv', csv([
          ['Vehicle', 'Diesel litres', 'L/100km', 'Fuel and AdBlue cost', 'Maintenance cost', 'Other cost', 'Total cost'],
          ...rows.map((r) => [names.vehicle(r.v.id), r.f.litres.toFixed(1), r.f.litresPer100Km?.toFixed(1) ?? '', r.f.fuelCost.toFixed(2), r.maintenance.toFixed(2), r.other.toFixed(2), r.total.toFixed(2)]),
        ]), 'text/csv')}>Export CSV</button>
      </PageHeader>
      <div className="stats stats--4">
        <Stat label="Fuel and AdBlue" value={money(fuelCost)} detail={num(litres) + ' L diesel'} />
        <Stat label="Fleet consumption" value={distance ? num(measured / distance * 100, 1) : '—'} detail="Litres per 100 km, full tank to full tank" />
        <Stat label="Maintenance" value={money(maintenance)} />
        <Stat label="Total costs" value={money(fuelCost + maintenance + other)} detail={'Includes ' + money(other) + ' other costs'} />
      </div>
      <div className="subtabs" role="tablist">
        <button role="tab" aria-selected={tab === 'summary'} onClick={() => setTab('summary')}>Cost by vehicle</button>
        <button role="tab" aria-selected={tab === 'fuel'} onClick={() => setTab('fuel')}>Fuel log</button>
        <button role="tab" aria-selected={tab === 'expenses'} onClick={() => setTab('expenses')}>Other expenses</button>
      </div>
      {tab === 'summary' && <Panel title="Cost by vehicle">
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Vehicle</th><th>Diesel</th><th>L/100 km</th><th>Fuel cost</th><th>Maintenance</th><th>Other</th><th>Total</th><th>Cost / km</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.v.id}>
            <td data-label="Vehicle"><b>{names.vehicle(r.v.id)}</b></td>
            <td data-label="Diesel">{r.v.kind === 'trailer' ? '—' : num(r.f.litres) + ' L'}</td>
            <td data-label="L/100 km">{r.f.litresPer100Km === null ? '—' : num(r.f.litresPer100Km, 1)}</td>
            <td data-label="Fuel cost">{money(r.f.fuelCost)}</td>
            <td data-label="Maintenance">{money(r.maintenance)}</td>
            <td data-label="Other">{money(r.other)}</td>
            <td data-label="Total"><b>{money(r.total)}</b><div className="bar"><span style={{ width: (r.total / max * 100) + '%' }} /></div></td>
            <td data-label="Cost / km">{r.f.distanceKm ? '$' + num(r.f.fuelCost / r.f.distanceKm, 2) : '—'}</td>
          </tr>)}</tbody>
        </table></div>
        <p className="hint">L/100 km uses diesel consumed between full tanks. Cost per km is approximate: fuel spending in the period divided by the measured distance. Unallocated expenses are included in totals only.</p>
      </Panel>}
      {tab === 'fuel' && <Panel>
        <RecordTable store="fuelEntries" rows={[...fuel].sort((a, b) => b.date.localeCompare(a.date))} {...(vehicle ? { initial: { vehicleId: vehicle } } : {})} columns={[
          { title: 'Date', render: (r) => formatDate(r.date) },
          { title: 'Truck', render: (r) => <b>{names.vehicle(r.vehicleId)}</b> },
          { title: 'Driver', render: (r) => names.driver(r.driverId) },
          { title: 'Type', render: (r) => <>{label(r.fuelType)}{r.fullTank && <div className="small muted">Full tank</div>}</> },
          { title: 'Litres', render: (r) => num(r.litres, 1) },
          { title: 'Cost', render: (r) => <>{money(r.cost)}<div className="small muted">{'$' + (r.cost / r.litres).toFixed(2) + '/L'}</div></> },
          { title: 'Odometer', render: (r) => num(r.odometerKm) + ' km' },
          { title: 'Station', render: (r) => r.station || '—' },
        ]} />
      </Panel>}
      {tab === 'expenses' && <Panel>
        <RecordTable store="expenses" rows={[...expenses].sort((a, b) => b.date.localeCompare(a.date))} {...(vehicle ? { initial: { vehicleId: vehicle } } : {})} columns={[
          { title: 'Date', render: (r) => formatDate(r.date) },
          { title: 'Vehicle', render: (r) => names.vehicle(r.vehicleId) },
          { title: 'Category', render: (r) => <Badge value={r.category} /> },
          { title: 'Description', render: (r) => r.description },
          { title: 'Amount', render: (r) => money(r.amount) },
        ]} />
      </Panel>}
    </div>
  )
}
