import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useApp } from '../app/AppContext'
import { dateState, SERVICE_WARNING_KM } from '../domain/operations'
import { addDays, formatDate, label, money, num, today } from '../domain/time'
import { Badge, PageHeader, Panel, Stat } from '../ui/common'
import { DateCell, RecordForm, RecordTable, useNames } from '../ui/records'
import type { Vehicle } from '../domain/types'

function serviceStatus(v: Vehicle, t: string): 'overdue' | 'soon' | 'ok' | 'none' {
  const d = dateState(v.nextServiceDate, t)
  const km = v.kind !== 'trailer' && v.nextServiceKm !== null ? v.nextServiceKm - v.odometerKm : null
  if (d === 'overdue' || (km !== null && km <= 0)) return 'overdue'
  if (d === 'soon' || (km !== null && km <= SERVICE_WARNING_KM)) return 'soon'
  if (!v.nextServiceDate && v.nextServiceKm === null) return 'none'
  return 'ok'
}

export function MaintenancePage() {
  const { data, now } = useApp()
  const names = useNames()
  const [params, setParams] = useSearchParams()
  const vehicle = params.get('vehicle') ?? ''
  const tab = params.get('tab') ?? 'schedule'
  const [recording, setRecording] = useState<Vehicle | null>(null)
  const t = today(now)
  const vehicles = data.vehicles.filter((v) => v.status !== 'retired' && (!vehicle || v.id === vehicle))
  const rank = { overdue: 0, soon: 1, ok: 2, none: 3 }
  const sorted = [...vehicles].sort((a, b) => rank[serviceStatus(a, t)] - rank[serviceStatus(b, t)] || (a.nextServiceDate ?? '9999').localeCompare(b.nextServiceDate ?? '9999'))
  const records = [...data.serviceRecords].sort((a, b) => b.date.localeCompare(a.date))
  const selected = records.filter((r) => !vehicle || r.vehicleId === vehicle)
  const total = selected.reduce((s, r) => s + r.partsCost + r.labourCost, 0)

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  return (
    <div className="page">
      <PageHeader title="Maintenance" subtitle="Services are due on the scheduled date or at the odometer limit, whichever comes first.">
        <select aria-label="Filter maintenance by vehicle" value={vehicle} onChange={(e) => set('vehicle', e.target.value)}>
          <option value="">All vehicles</option>
          {data.vehicles.map((v) => <option key={v.id} value={v.id}>{names.vehicle(v.id)}</option>)}
        </select>
      </PageHeader>
      <div className="stats stats--4">
        <Stat label="Overdue services" value={vehicles.filter((v) => serviceStatus(v, t) === 'overdue').length} tone="critical" />
        <Stat label="Due soon" value={vehicles.filter((v) => serviceStatus(v, t) === 'soon').length} detail="Within 30 days or 1,000 km" tone="warning" />
        <Stat label="Service records" value={selected.length} />
        <Stat label="Total maintenance cost" value={money(total)} />
      </div>
      <div className="subtabs" role="tablist">
        {[['schedule', 'Service schedule'], ['history', 'Service history'], ['tyres', 'Tyres']].map(([k, title]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => set('tab', k ?? 'schedule')}>{title}</button>
        ))}
      </div>
      {tab === 'schedule' && <Panel>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Vehicle</th><th>Odometer</th><th>Due date</th><th>Due km</th><th>Km remaining</th><th>Last service</th><th>Status</th><th></th></tr></thead>
          <tbody>{sorted.map((v) => {
            const last = records.find((r) => r.vehicleId === v.id && r.type === 'scheduled')
            const status = serviceStatus(v, t)
            const left = v.nextServiceKm === null ? null : v.nextServiceKm - v.odometerKm
            return <tr key={v.id}>
              <td data-label="Vehicle"><b>{names.vehicle(v.id)}</b><div className="small muted">{v.make} {v.model}</div></td>
              <td data-label="Odometer">{v.kind === 'trailer' ? '—' : num(v.odometerKm) + ' km'}</td>
              <td data-label="Due date"><DateCell value={v.nextServiceDate} now={now} /></td>
              <td data-label="Due km">{v.nextServiceKm === null ? '—' : num(v.nextServiceKm) + ' km'}</td>
              <td data-label="Km remaining" className={left !== null && left <= 0 ? 'text-critical' : ''}>{left === null ? '—' : num(left) + ' km'}</td>
              <td data-label="Last service">{last ? formatDate(last.date) : '—'}</td>
              <td data-label="Status"><Badge value={status} text={status === 'soon' ? 'Due soon' : status === 'none' ? 'Not scheduled' : undefined} /></td>
              <td className="table__actions"><button type="button" className="btn btn--small" onClick={() => setRecording(v)}>Record service</button></td>
            </tr>
          })}</tbody>
        </table></div>
      </Panel>}
      {tab === 'history' && <Panel>
        <RecordTable store="serviceRecords" rows={records} filter={(r) => !vehicle || r.vehicleId === vehicle}
          {...(vehicle ? { initial: { vehicleId: vehicle, odometerKm: data.vehicles.find((v) => v.id === vehicle)?.odometerKm ?? 0 } } : {})}
          columns={[
            { title: 'Date', render: (r) => formatDate(r.date) },
            { title: 'Vehicle', render: (r) => <b>{names.vehicle(r.vehicleId)}</b> },
            { title: 'Type', render: (r) => <Badge value={r.type} /> },
            { title: 'Work', render: (r) => <>{r.description}<div className="small muted">{r.workshop}</div></> },
            { title: 'Odometer', render: (r) => num(r.odometerKm) + ' km' },
            { title: 'Cost', render: (r) => money(r.partsCost + r.labourCost) },
            { title: 'Next service', render: (r) => r.nextDueDate || r.nextDueKm !== null ? <>{r.nextDueDate && formatDate(r.nextDueDate)}{r.nextDueKm !== null && <div className="small muted">{num(r.nextDueKm) + ' km'}</div>}</> : '—' },
          ]} />
      </Panel>}
      {tab === 'tyres' && <Panel>
        <RecordTable store="tyres" rows={data.tyres} filter={(r) => !vehicle || r.vehicleId === vehicle}
          {...(vehicle ? { initial: { vehicleId: vehicle } } : {})}
          columns={[
            { title: 'Vehicle', render: (r) => <b>{names.vehicle(r.vehicleId)}</b> },
            { title: 'Position', render: (r) => r.position },
            { title: 'Tyre', render: (r) => <>{r.brand}<div className="small muted">{r.serial}</div></> },
            { title: 'Tread', render: (r) => <span className={r.treadMm < 1.5 ? 'text-critical' : r.treadMm < 3 ? 'text-warning' : ''}>{num(r.treadMm, 1)} mm{r.treadMm < 1.5 && ' — replace'}</span> },
            { title: 'Pressure', render: (r) => r.pressureKpa === null ? '—' : num(r.pressureKpa) + ' kPa' },
            { title: 'Inspected', render: (r) => formatDate(r.inspectedDate) },
            { title: 'Status', render: (r) => <Badge value={r.status} text={label(r.status)} /> },
          ]} />
      </Panel>}
      {recording && <RecordForm store="serviceRecords" initial={{
        vehicleId: recording.id, odometerKm: recording.odometerKm,
        nextDueDate: addDays(t, 90),
        nextDueKm: recording.kind === 'trailer' ? null : recording.odometerKm + 15000,
      }} onClose={() => setRecording(null)} />}
    </div>
  )
}
