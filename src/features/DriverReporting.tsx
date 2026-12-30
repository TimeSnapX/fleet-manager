import { useState, useSyncExternalStore, useEffect } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { errorMessage, useApp } from '../app/AppContext'
import { JOB_TRANSITIONS, isTerminal } from '../domain/live'
import type { Job, JobStatus } from '../domain/live'
import { assessFatigue } from '../domain/fatigue'
import { duration, label } from '../domain/time'
import { Badge, Empty, PageHeader, Panel, Stat } from '../ui/common'
import { useNames } from '../ui/records'
import { reporter } from '../services/reporter'
import type { DemoLiveClient } from '../services/live'
import { JobHistory, TransitionDialog, useJobActions } from './Dispatch'

export function DriverPage() {
  const { data, workspace, remote, snapshot, live, notify, now } = useApp()
  const names = useNames()
  const [truck, setTruck] = useState(data.vehicles.find((v) => v.kind !== 'trailer' && v.status === 'active')?.id ?? '')
  const [ack, setAck] = useState(false)
  const [editing, setEditing] = useState<{ job: Job; to: JobStatus } | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const state = useSyncExternalStore(reporter.subscribe, reporter.get)
  const actions = useJobActions()
  const navigate = useNavigate()

  const driverSession = remote?.session.role === 'driver' ? remote.session : null
  const vehicleId = driverSession?.vehicleId ?? truck
  const assignment = data.assignments.find((a) => a.vehicleId === vehicleId && (a.status === 'active' || a.status === 'planned'))
  const driverId = driverSession?.driverId ?? assignment?.driverId ?? null
  const jobs = snapshot.jobs.filter((j) => j.vehicleId === vehicleId && (!driverSession || j.driverId === driverSession.driverId))
    .sort((a, b) => Number(isTerminal(a.status)) - Number(isTerminal(b.status)))
  const fatigue = driverId ? assessFatigue(driverId, data.fatigueEntries, now) : null

  useEffect(() => {
    if (reporter.get().active && workspace !== 'operational') void reporter.stop()
  }, [workspace])

  return (
    <div className="page page--narrow">
      <PageHeader title="Driver reporting" subtitle="Share truck location during a shift and update delivery jobs." />
      <Panel title="Location tracking">
        <div className="stack">
          {driverSession ? (
            <p>Signed in as <b>{driverSession.name}</b> · {names.vehicle(vehicleId)}</p>
          ) : (
            <div className="field"><label htmlFor="reporter-truck">Truck</label>
              <select id="reporter-truck" value={truck} disabled={state.active} onChange={(e) => setTruck(e.target.value)}>
                <option value="">Choose…</option>
                {data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired').map((v) => <option key={v.id} value={v.id}>{v.fleetNo} · {v.registration}</option>)}
              </select>
            </div>
          )}
          <div className="notice">
            <b>Tracking notice</b>
            <p>When tracking is on, this phone sends the truck's location, speed and heading to the fleet server while you are on shift. Managers can see these positions. Delivery updates also record their time and location. Stop tracking at the end of your shift or when taking a break.</p>
          </div>
          {workspace === 'demo' ? (
            <div className="notice notice--warning">
              Demo mode: the selected truck is simulated and your phone's location is not sent.
              <div><button type="button" className="btn btn--small" onClick={() => navigate('/settings')}>Switch to operational workspace</button></div>
            </div>
          ) : (
            <>
              <p className="hint">Phone browsers may stop reporting when the screen locks or you switch to another app, such as navigation. For continuous tracking, use a native app wrapper or vehicle telematics.</p>
              {!remote ? <p><Link to="/settings">Connect to the fleet server</Link> to start reporting.</p> : state.active ? (
                <>
                  <div className="stats stats--4 stats--compact">
                    <Stat label="Tracking" value={<Badge value="live" text="On" />} />
                    <Stat label="Sent" value={state.sent} />
                    <Stat label="Failed" value={state.failed} />
                  </div>
                  <button type="button" className="btn btn--danger" onClick={() => void reporter.stop()}>Stop tracking</button>
                </>
              ) : (
                <>
                  <label className="inline"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I have read the tracking notice.</label>
                  <button type="button" className="btn btn--primary" disabled={!ack || !vehicleId} onClick={() => reporter.start(live, vehicleId, driverId)}>Start tracking</button>
                </>
              )}
            </>
          )}
          {state.error && <p className="notice notice--critical" role="alert">{state.error}</p>}
          {state.last && <p className="small muted mono">Last fix: {state.last.lat.toFixed(5)}, {state.last.lng.toFixed(5)}</p>}
        </div>
      </Panel>

      {fatigue && fatigue.level !== 'no_data' && (
        <Panel title="Work and rest">
          <div className="toolbar"><Badge value={fatigue.level} /><span>Last 24 hours: <b>{duration(fatigue.windows[3]?.workMs ?? 0)}</b> worked</span></div>
          {fatigue.messages.map((m) => <p key={m.text} className={'small text-' + (m.level === 'breach' ? 'critical' : 'warning')}>{m.text}</p>)}
        </Panel>
      )}

      {actions.queued.length > 0 && (
        <Panel title={'Offline updates (' + actions.queued.length + ')'}>
          <ul className="stack">{actions.queued.map((q) => (
            <li key={q.eventId} className="toolbar">
              <span>{snapshot.jobs.find((j) => j.id === q.jobId)?.reference ?? q.jobId} → {label(q.to)}</span>
              <button type="button" className="btn btn--small" onClick={() => actions.discard(q.eventId)}>Discard</button>
            </li>
          ))}</ul>
          <button type="button" className="btn btn--primary" onClick={() => void actions.flush().catch((e) => notify(errorMessage(e), 'error'))}>Retry sending</button>
        </Panel>
      )}

      <Panel title="Delivery jobs" actions={workspace === 'demo' ? (
        <button type="button" className="btn btn--small" onClick={() => { (live as DemoLiveClient).simulator.resumeAll(); notify('Demo trucks resumed automatic updates.') }}>Resume automatic updates</button>
      ) : undefined}>
        {jobs.length === 0 && <Empty>No jobs for this truck.</Empty>}
        <div className="stack">
          {jobs.map((j) => (
            <article className="job" key={j.id}>
              <div className="toolbar"><b>{j.customer}</b><span className="spacer" /><Badge value={j.status} /></div>
              <div className="small muted">{j.reference} · {j.address} · {j.pallets} pallets · {j.deliveryWindow}</div>
              {!isTerminal(j.status) && (
                <div className="actions">
                  {JOB_TRANSITIONS[j.status].map((s, i) => (
                    <button type="button" key={s} className={'btn btn--small ' + (i === 0 ? 'btn--primary' : '')} onClick={() => setEditing({ job: j, to: s })}>{label(s)}</button>
                  ))}
                </div>
              )}
              <button type="button" className="btn btn--small btn--ghost" onClick={() => setExpanded(expanded === j.id ? null : j.id)}>{expanded === j.id ? 'Hide history' : 'Show history'}</button>
              {expanded === j.id && <JobHistory job={j} />}
            </article>
          ))}
        </div>
      </Panel>
      {editing && <TransitionDialog job={editing.job} initialStatus={editing.to} onClose={() => setEditing(null)} />}
    </div>
  )
}
