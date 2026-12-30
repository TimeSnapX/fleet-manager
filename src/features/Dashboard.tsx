import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../app/AppContext'
import { allAlerts } from '../domain/operations'
import type { Alert } from '../domain/operations'
import { freshness, isTerminal } from '../domain/live'
import { assessFatigue } from '../domain/fatigue'
import { formatDate, label, money, today } from '../domain/time'
import { Badge, Empty, PageHeader, Panel, Stat } from '../ui/common'
import { useNames } from '../ui/records'
import { FleetMap } from './FleetMap'

export function Dashboard() {
  const { data, now, snapshot } = useApp()
  const names = useNames()
  const alerts = useMemo(() => allAlerts(data, now), [data, now])
  const [filter, setFilter] = useState('all')
  const trucks = data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired')
  const offRoad = data.vehicles.filter((v) => v.status === 'off_road')
  const live = snapshot.positions.filter((p) => freshness(p, now) === 'live').length
  const due = alerts.filter((a) => a.category === 'maintenance' || a.title === 'Registration' || a.title === 'Certificate of inspection' || a.title === 'Insurance' || a.category === 'driver')
  const fatigue = data.drivers.filter((d) => d.status !== 'inactive')
    .map((d) => ({ d, f: assessFatigue(d.id, data.fatigueEntries, now) }))
    .filter((x) => x.f.level === 'warning' || x.f.level === 'breach')
    .sort((a, b) => (a.f.level === b.f.level ? 0 : a.f.level === 'breach' ? -1 : 1))
  const openJobs = snapshot.jobs.filter((j) => !isTerminal(j.status))
  const month = today(now).slice(0, 7)
  const inMonth = (d: string) => d.slice(0, 7) === month
  const costs = data.fuelEntries.filter((f) => inMonth(f.date)).reduce((s, f) => s + f.cost, 0) +
    data.serviceRecords.filter((s) => inMonth(s.date)).reduce((s, r) => s + r.partsCost + r.labourCost, 0) +
    data.expenses.filter((e) => inMonth(e.date)).reduce((s, e) => s + e.amount, 0)

  const filtered = alerts.filter((a) => filter === 'all' || (filter === 'critical' ? a.severity === 'critical' : a.category === filter))
  const subject = (a: Alert) => a.category === 'fatigue' || a.category === 'driver' ? names.driver(a.entityId)
    : a.category === 'equipment' ? '' : names.truck(a.entityId)

  return (
    <div className="page">
      <PageHeader title="Dashboard" subtitle={`Eagle Farm depot · ${formatDate(today(now))}`}>
        <Link className="btn" to="/checks">New pre-start</Link>
        <Link className="btn btn--primary" to="/dispatch">Open dispatch</Link>
      </PageHeader>
      <div className="stats">
        <Stat label="Trucks" value={trucks.length} detail={`${data.vehicles.filter((v) => v.kind === 'trailer' && v.status !== 'retired').length} trailers · ${live} reporting live`} />
        <Stat label="Off road" value={offRoad.length} detail={offRoad.map((v) => v.fleetNo).join(', ') || 'All vehicles available'} tone={offRoad.length ? 'critical' : 'good'} />
        <Stat label="Due or overdue" value={due.length} detail={`${due.filter((a) => a.severity === 'critical').length} overdue · ${due.filter((a) => a.severity === 'warning').length} coming due`} tone={due.some((a) => a.severity === 'critical') ? 'critical' : undefined} />
        <Stat label="Fatigue alerts" value={fatigue.length} detail={`${fatigue.filter((x) => x.f.level === 'breach').length} limit exceeded`} tone={fatigue.some((x) => x.f.level === 'breach') ? 'critical' : fatigue.length ? 'warning' : 'good'} />
        <Stat label="Open jobs" value={openJobs.length} detail={`${snapshot.jobs.filter((j) => j.status === 'complete').length} completed`} />
        <Stat label="Costs this month" value={money(costs)} detail="Fuel, maintenance and other costs" />
      </div>
      <div className="dashboard-grid">
        <Panel title={`Alerts (${alerts.length})`} actions={
          <select aria-label="Filter alerts" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All alerts</option><option value="critical">Critical only</option>
            <option value="vehicle">Vehicles</option><option value="driver">Driver licences</option>
            <option value="maintenance">Maintenance</option><option value="defect">Defects</option>
            <option value="fatigue">Fatigue</option><option value="equipment">Pallet jacks</option>
          </select>
        }>
          {filtered.length === 0 ? <Empty>No alerts.</Empty> : (
            <ul className="alerts">
              {filtered.slice(0, 14).map((a) => (
                <li key={a.id}>
                  <Link to={a.to}>
                    <span className={`dot dot--${a.severity}`} />
                    <span className="alerts__body">
                      <span><b>{subject(a) && subject(a) + ' · '}{a.title}</b></span>
                      <span className="small muted">{a.detail}</span>
                    </span>
                    <Badge value={a.category} text={label(a.category)} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {filtered.length > 14 && <details className="more"><summary>Show {filtered.length - 14} more alerts</summary>
            <ul className="alerts">{filtered.slice(14).map((a) => (
              <li key={a.id}><Link to={a.to}><span className={`dot dot--${a.severity}`} /><span className="alerts__body"><span><b>{subject(a) && subject(a) + ' · '}{a.title}</b></span><span className="small muted">{a.detail}</span></span></Link></li>
            ))}</ul>
          </details>}
        </Panel>
        <div className="stack">
          <Panel title="Fleet map" actions={<Link to="/map">Open map</Link>}><FleetMap compact /></Panel>
          <Panel title="Fatigue" actions={<Link to="/drivers">All drivers</Link>}>
            {fatigue.length === 0 ? <Empty>No fatigue alerts.</Empty> : (
              <ul className="alerts">{fatigue.map(({ d, f }) => (
                <li key={d.id}><Link to={`/drivers?fatigue=${d.id}`}><span className="alerts__body"><b>{d.name}</b><span className="small muted">{f.messages[0]?.text}</span></span><Badge value={f.level} /></Link></li>
              ))}</ul>
            )}
          </Panel>
          <Panel title="Off-road vehicles">
            {offRoad.length === 0 ? <Empty>No vehicles off road.</Empty> : (
              <ul className="alerts">{offRoad.map((v) => (
                <li key={v.id}><Link to={`/vehicles?edit=${v.id}`}><span className="alerts__body"><b>{names.vehicle(v.id)}</b><span className="small muted">{v.offRoadReason}</span></span></Link></li>
              ))}</ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}
