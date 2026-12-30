import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { errorMessage, useApp } from '../app/AppContext'
import type { Driver, FatigueEntry, Vehicle } from '../domain/types'
import { driverAlerts, vehicleAlerts } from '../domain/operations'
import { assessFatigue } from '../domain/fatigue'
import { duration, formatDate, label } from '../domain/time'
import { AlertBadgeList, Badge, Modal, PageHeader, Panel, Stat } from '../ui/common'
import { DateCell, Km, RecordForm, RecordTable } from '../ui/records'

export function VehiclesPage() {
  const { data, now } = useApp()
  const [params, setParams] = useSearchParams()
  const [kind, setKind] = useState('all')
  const edit = params.get('edit')
  const editing = data.vehicles.find((v) => v.id === edit)
  const rows = useMemo(() => [...data.vehicles].sort((a, b) => a.fleetNo.localeCompare(b.fleetNo, 'en', { numeric: true })), [data.vehicles])
  return (
    <div className="page">
      <PageHeader title="Vehicles" subtitle="Trucks and trailers, with registration, inspection and service dates." />
      <div className="stats stats--4">
        <Stat label="Trucks" value={rows.filter((v) => v.kind !== 'trailer' && v.status !== 'retired').length} />
        <Stat label="Trailers" value={rows.filter((v) => v.kind === 'trailer' && v.status !== 'retired').length} />
        <Stat label="Active" value={rows.filter((v) => v.status === 'active').length} tone="good" />
        <Stat label="Off road" value={rows.filter((v) => v.status === 'off_road').length} tone={rows.some((v) => v.status === 'off_road') ? 'critical' : undefined} />
      </div>
      <Panel>
        <div className="toolbar toolbar--bottom">
          <select aria-label="Filter vehicle type" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">All vehicles</option><option value="trucks">Trucks</option><option value="trailer">Trailers</option><option value="off_road">Off road</option>
          </select>
        </div>
        <RecordTable
          store="vehicles" rows={rows} addLabel="Add vehicle"
          filter={(v) => kind === 'all' || (kind === 'trucks' ? v.kind !== 'trailer' : kind === 'trailer' ? v.kind === 'trailer' : v.status === 'off_road')}
          columns={[
            { title: 'Vehicle', render: (v: Vehicle) => <><b>{v.fleetNo}</b><div className="small muted">{v.registration} {v.regoState}</div></> },
            { title: 'Type', render: (v) => <>{v.make} {v.model}<div className="small muted">{label(v.kind)} · {v.requiredLicence}</div></> },
            { title: 'Status', render: (v) => <><Badge value={v.status} />{v.status === 'off_road' && <div className="small muted">{v.offRoadReason}</div>}</> },
            { title: 'Odometer', render: (v) => v.kind === 'trailer' ? '—' : <Km value={v.odometerKm} /> },
            { title: 'Registration', render: (v) => <DateCell value={v.regoExpiry} now={now} /> },
            { title: 'Inspection', render: (v) => <DateCell value={v.coiExpiry} now={now} /> },
            { title: 'Alerts', render: (v) => {
              const a = vehicleAlerts(v, now)
              return a.length ? <AlertBadgeList alerts={a} /> : <span className="muted">—</span>
            } },
          ]}
        />
      </Panel>
      {editing && <RecordForm key={editing.id} store="vehicles" record={editing} onClose={() => setParams({})} />}
    </div>
  )
}

function FatigueDetails({ driver, onClose }: { driver: Driver; onClose(): void }) {
  const { data, now, service, notify } = useApp()
  const [editor, setEditor] = useState<{ record?: FatigueEntry } | null>(null)
  const [error, setError] = useState('')
  const assessment = assessFatigue(driver.id, data.fatigueEntries, now)
  const entries = data.fatigueEntries.filter((e) => e.driverId === driver.id).sort((a, b) => b.start.localeCompare(a.start))
  const [showAll, setShowAll] = useState(false)

  async function change(kind: FatigueEntry['kind']) {
    setError('')
    try { await service.switchDuty(driver.id, kind); notify(`${driver.name}: ${label(kind).toLowerCase()} started.`) }
    catch (e) { setError(errorMessage(e)) }
  }

  return (
    <Modal title={`Work and rest · ${driver.name}`} onClose={onClose} wide>
      <div className="stack">
        <div className="toolbar">
          <Badge value={assessment.level} />
          <span>Current: <b>{assessment.current ? label(assessment.current.kind) : 'Not recorded'}</b></span>
          <span className="spacer" />
          <button className="btn btn--small" onClick={() => change('work')}>Start work</button>
          <button className="btn btn--small" onClick={() => change('rest')}>Start rest</button>
          <button className="btn btn--small" onClick={() => change('stationary_rest')}>Start stationary rest</button>
        </div>
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <AlertBadgeList alerts={assessment.messages.map((m, i) => ({ id: String(i), detail: m.text, severity: m.level === 'breach' ? 'critical' : 'warning' }))} />
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Rolling period</th><th>Work</th><th>Maximum work</th><th>Recorded rest</th><th>Not recorded</th><th>Status</th></tr></thead>
            <tbody>{assessment.windows.map((w) => (
              <tr key={w.rule.key}>
                <td data-label="Rolling period">{w.rule.label}</td>
                <td data-label="Work"><b>{duration(w.workMs)}</b></td>
                <td data-label="Maximum work">{duration(w.rule.maxWorkMs)}</td>
                <td data-label="Recorded rest">{duration(w.restMs)}</td>
                <td data-label="Not recorded">{duration(w.unknownMs)}</td>
                <td data-label="Status"><Badge value={w.level} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="hint">
          Advisory only, based on NHVR standard hours for solo drivers. Unrecorded time is not treated as rest.
          Use the official written or approved electronic work diary as the legal record.
          {driver.fatiguePlan !== 'standard' && ` This driver's plan is ${label(driver.fatiguePlan)}; follow the accredited hours. The figures here still use standard hours as a reference.`}
        </p>
        <div className="panel__head"><h3>Log</h3><button className="btn btn--small btn--primary" onClick={() => setEditor({})}>Add entry</button></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Activity</th><th>Start</th><th>End</th><th>Duration</th><th></th></tr></thead>
            <tbody>{entries.slice(0, showAll ? undefined : 10).map((e) => (
              <tr key={e.id}>
                <td data-label="Activity"><Badge value={e.kind} /></td>
                <td data-label="Start">{formatDate(e.start)}</td>
                <td data-label="End">{e.end ? formatDate(e.end) : 'Ongoing'}</td>
                <td data-label="Duration">{duration((e.end ? Date.parse(e.end) : now) - Date.parse(e.start))}</td>
                <td data-label="Actions"><button className="btn btn--small" onClick={() => setEditor({ record: e })}>Edit</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {!showAll && entries.length > 10 && <button className="btn" onClick={() => setShowAll(true)}>Show all {entries.length} entries</button>}
        {editor && <RecordForm store="fatigueEntries" {...(editor.record ? { record: editor.record } : { initial: { driverId: driver.id } })} onClose={() => setEditor(null)} />}
      </div>
    </Modal>
  )
}

export function DriversPage() {
  const { data, now } = useApp()
  const [params, setParams] = useSearchParams()
  const editing = data.drivers.find((d) => d.id === params.get('edit'))
  const fatigueDriver = data.drivers.find((d) => d.id === params.get('fatigue'))
  const assessments = useMemo(() => new Map(data.drivers.map((d) => [d.id, assessFatigue(d.id, data.fatigueEntries, now)])), [data.drivers, data.fatigueEntries, now])
  return (
    <div className="page">
      <PageHeader title="Drivers" subtitle="Driver pool, licences and work and rest against NHVR standard hours." />
      <div className="stats stats--4">
        <Stat label="Driver pool" value={data.drivers.filter((d) => d.status !== 'inactive').length} />
        <Stat label="Available" value={data.drivers.filter((d) => d.status === 'available').length} tone="good" />
        <Stat label="Licence warnings" value={data.drivers.reduce((s, d) => s + driverAlerts(d, now).filter((a) => a.id.endsWith(':licence')).length, 0)} tone="warning" />
        <Stat label="Fatigue alerts" value={[...assessments.values()].filter((a) => a.level === 'warning' || a.level === 'breach').length} tone="critical" />
      </div>
      <Panel>
        <RecordTable store="drivers" rows={data.drivers} addLabel="Add driver" columns={[
          { title: 'Driver', render: (d) => <><b>{d.name}</b><div className="small muted">{label(d.employment)}</div></> },
          { title: 'Licence', render: (d) => <><b>{d.licenceClass}</b> <span className="muted">{d.licenceState}</span><div className="small"><DateCell value={d.licenceExpiry} now={now} /></div></> },
          { title: 'Availability', render: (d) => <Badge value={d.status} /> },
          { title: 'Work, last 5½ h', render: (d) => duration(assessments.get(d.id)?.windows[0]?.workMs ?? 0) },
          { title: 'Work, 24 h', render: (d) => duration(assessments.get(d.id)?.windows[3]?.workMs ?? 0) },
          { title: 'Work, 7 days', render: (d) => duration(assessments.get(d.id)?.windows[4]?.workMs ?? 0) },
          { title: 'Fatigue', render: (d) => {
            const a = assessments.get(d.id)
            if (d.status === 'inactive' || !a) return '—'
            return <><Badge value={a.level} />{a.messages[0] && <div className="small muted">{a.messages[0].text}</div>}</>
          } },
          { title: 'Work and rest', render: (d) => <button type="button" className="btn btn--small" onClick={() => setParams({ fatigue: d.id })}>View log</button> },
        ]} />
      </Panel>
      <p className="hint">Fatigue figures are a high-level advisory check against NHVR standard hours for solo drivers. The official work diary remains the legal record.</p>
      {editing && <RecordForm key={editing.id} store="drivers" record={editing} onClose={() => setParams({})} />}
      {fatigueDriver && <FatigueDetails key={fatigueDriver.id} driver={fatigueDriver} onClose={() => setParams({})} />}
    </div>
  )
}
