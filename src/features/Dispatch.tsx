/* eslint-disable react-refresh/only-export-components */
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { errorMessage, useApp } from '../app/AppContext'
import { JOB_STATUSES, JOB_TRANSITIONS, isTerminal } from '../domain/live'
import type { Job, JobStatus } from '../domain/live'
import { formatDate, label, today } from '../domain/time'
import { Badge, Empty, Modal, PageHeader, Panel } from '../ui/common'
import { useNames } from '../ui/records'
import { ApiError, currentFix, makeTransition, TransitionQueue } from '../services/live'
import type { DemoLiveClient } from '../services/live'
import { DEPOT, DEMO_PLACES } from '../services/simulator'
import { newId } from '../services/ids'
import { SimulationControls } from './FleetMap'

export function useJobActions() {
  const { live, workspace, remote, snapshot, notify } = useApp()
  const scope = remote ? `${remote.baseUrl}|${remote.session.role}|${remote.session.driverId ?? remote.session.name}` : 'none'
  const queue = new TransitionQueue(scope)
  const [queued, setQueued] = useState(() => remote ? queue.list() : [])

  useEffect(() => {
    let cancelled = false
    const flush = async () => {
      if (!remote) return
      const q = new TransitionQueue(scope)
      try { await q.flush(live) } catch (e) {
        if (!cancelled && e instanceof ApiError) notify(errorMessage(e), 'error')
      }
      if (!cancelled) setQueued(q.list())
    }
    window.addEventListener('online', flush)
    return () => { cancelled = true; window.removeEventListener('online', flush) }
  }, [live, remote, scope, notify])

  async function transition(job: Job, to: JobStatus, note: string): Promise<'sent' | 'queued'> {
    let request
    if (workspace === 'demo') {
      const p = snapshot.positions.find((x) => x.vehicleId === job.vehicleId)
      request = makeTransition(job, to, p ? { lat: p.lat, lng: p.lng, accuracyM: p.accuracyM } : null, p ? 'simulator' : 'unavailable', note)
    } else {
      // Managers may dispatch without sharing their own location; use the truck's latest position only if fresh.
      if (remote?.session.role === 'driver') {
        const fix = await currentFix()
        request = makeTransition(job, to, fix, 'phone', note)
      } else {
        const p = snapshot.positions.find((x) => x.vehicleId === job.vehicleId)
        const fresh = p && !p.ended && Date.now() - Date.parse(p.recordedAt) < 2 * 60_000
        request = makeTransition(job, to, fresh ? { lat: p.lat, lng: p.lng, accuracyM: p.accuracyM } : null,
          fresh && p.source !== 'simulator' ? p.source : 'unavailable', note)
        if (fresh && p.source === 'simulator') request = makeTransition(job, to, { lat: p.lat, lng: p.lng, accuracyM: p.accuracyM }, 'simulator', note)
      }
    }
    const pending = remote ? queue.list() : []
    if (pending.length) {
      queue.add(request)
      setQueued(queue.list())
      return 'queued'
    }
    try {
      await live.transition(request)
      return 'sent'
    } catch (e) {
      if (remote && e instanceof ApiError && (e.status === 400 || e.status === 403 || e.status === 404 || e.status === 409)) throw e
      if (remote && remote.session.role === 'driver') {
        queue.add(request)
        setQueued(queue.list())
        return 'queued'
      }
      throw e
    }
  }

  async function flush() {
    try {
      const n = await queue.flush(live)
      notify(`${n} queued update${n === 1 ? '' : 's'} sent.`)
    } finally {
      setQueued(queue.list())
    }
  }
  function discard(id: string) {
    queue.remove(id)
    setQueued(queue.list())
  }
  return { transition, queued, flush, discard }
}

export function TransitionDialog({ job: initialJob, onClose, initialStatus }: { job: Job; onClose(): void; initialStatus?: JobStatus }) {
  const { snapshot, notify } = useApp()
  // Keep the version the user opened so concurrent changes are detected.
  const [job] = useState(initialJob)
  const current = snapshot.jobs.find((j) => j.id === job.id) ?? job
  const [to, setTo] = useState<JobStatus | ''>(initialStatus ?? JOB_TRANSITIONS[job.status][0] ?? '')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const actions = useJobActions()
  const { remote } = useApp()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!to) return
    setBusy(true)
    setError('')
    try {
      const result = await actions.transition(job, to, note)
      notify(result === 'queued' ? 'Update saved offline. It will be sent when you retry.' : `${job.reference}: ${label(to)}.`)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally { setBusy(false) }
  }

  const needsReason = to === 'partial' || to === 'failed' || to === 'cancelled'
  return (
    <Modal title={`Update ${job.reference}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p><b>{current.customer}</b><br /><span className="muted">{current.address}</span></p>
        {current.version !== job.version && <p className="notice notice--warning">This job changed while the form was open. Close and reopen it to see the latest status.</p>}
        <div className="form-grid">
          <div className="field field--wide">
            <label htmlFor="transition-status">New status</label>
            <select id="transition-status" value={to} onChange={(e) => setTo(e.target.value as JobStatus)}>
              {JOB_TRANSITIONS[job.status].map((s) => <option key={s} value={s}>{label(s)}</option>)}
            </select>
          </div>
          <div className="field field--wide">
            <label htmlFor="transition-note">{needsReason ? 'Reason *' : 'Note'}</label>
            <textarea id="transition-note" rows={3} value={note} required={needsReason} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        {remote?.session.role === 'driver' && <p className="hint">Your phone location will be recorded with this update. If location is unavailable, the update will say so.</p>}
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn--primary" disabled={busy || !to}>{busy ? 'Saving…' : 'Save status'}</button></div>
      </form>
    </Modal>
  )
}

export function JobHistory({ job }: { job: Job }) {
  return (
    <ol className="timeline">
      {job.history.map((h) => (
        <li key={h.id}>
          <Badge value={h.to} />
          <div>
            <div>{formatDate(h.at)} <span className="muted">· {h.actor}</span></div>
            <div className="small muted mono">
              {h.location ? `${h.location.lat.toFixed(5)}, ${h.location.lng.toFixed(5)} (${label(h.locationSource)})` : 'Location unavailable'}
            </div>
            {h.note && <div className="small">{h.note}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

function NewJobDialog({ onClose }: { onClose(): void }) {
  const { data, live, workspace, notify, now } = useApp()
  const [values, setValues] = useState({
    assignmentId: '', vehicleId: '', driverId: '', customer: '', address: '', lat: '', lng: '',
    pallets: '1', deliveryWindow: '',
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof values, v: string) => setValues((old) => ({ ...old, [k]: v }))
  const assignments = data.assignments.filter((a) => a.date === today(now) && (a.status === 'planned' || a.status === 'active'))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const v = data.vehicles.find((x) => x.id === values.vehicleId)
      const d = data.drivers.find((x) => x.id === values.driverId)
      if (!v || v.status !== 'active') throw new Error('Choose an active truck.')
      if (!d || d.status !== 'available') throw new Error('Choose an available driver.')
      if (d.licenceExpiry < today(now)) throw new Error("The driver's licence has expired.")
      const id = newId()
      const depot = workspace === 'demo' ? { ...DEPOT, accuracyM: null } : null
      await live.createJob({
        id, reference: (workspace === 'demo' ? 'DEMO-' : 'JOB-') + id.slice(0, 6).toUpperCase(),
        customer: values.customer, address: values.address,
        destination: { lat: Number(values.lat), lng: Number(values.lng) },
        vehicleId: v.id, driverId: d.id, assignmentId: values.assignmentId || null,
        pallets: Number(values.pallets), deliveryWindow: values.deliveryWindow,
        location: depot, locationSource: depot ? 'simulator' : 'unavailable',
      })
      notify('Delivery job created.')
      onClose()
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }

  return (
    <Modal title="New delivery job" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <div className="field field--wide"><label htmlFor="job-run">Today's run</label>
            <select id="job-run" value={values.assignmentId} onChange={(e) => {
              const a = assignments.find((x) => x.id === e.target.value)
              setValues((o) => ({ ...o, assignmentId: e.target.value, ...(a ? { vehicleId: a.vehicleId, driverId: a.driverId } : {}) }))
            }}>
              <option value="">None</option>
              {assignments.map((a) => <option key={a.id} value={a.id}>{a.runName}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="job-truck">Truck *</label>
            <select id="job-truck" required value={values.vehicleId} onChange={(e) => set('vehicleId', e.target.value)}>
              <option value="">Choose…</option>
              {data.vehicles.filter((v) => v.kind !== 'trailer' && v.status === 'active').map((v) => <option key={v.id} value={v.id}>{v.fleetNo} · {v.registration}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="job-driver">Driver *</label>
            <select id="job-driver" required value={values.driverId} onChange={(e) => set('driverId', e.target.value)}>
              <option value="">Choose…</option>
              {data.drivers.filter((d) => d.status === 'available').map((d) => <option key={d.id} value={d.id}>{d.name} ({d.licenceClass})</option>)}
            </select>
          </div>
          {workspace === 'demo' && <div className="field field--wide"><label htmlFor="job-demo">Demo destination</label>
            <select id="job-demo" defaultValue="" onChange={(e) => {
              const p = DEMO_PLACES[Number(e.target.value)]
              if (p && e.target.value !== '') setValues((o) => ({ ...o, customer: p.name, address: p.address, lat: String(p.lat), lng: String(p.lng) }))
            }}>
              <option value="">Choose a demo destination…</option>
              {DEMO_PLACES.map((p, i) => <option key={p.name} value={i}>{p.name}</option>)}
            </select>
          </div>}
          <div className="field field--wide"><label htmlFor="job-customer">Customer *</label><input id="job-customer" required value={values.customer} onChange={(e) => set('customer', e.target.value)} /></div>
          <div className="field field--wide"><label htmlFor="job-address">Delivery address *</label><input id="job-address" required value={values.address} onChange={(e) => set('address', e.target.value)} /></div>
          <div className="field"><label htmlFor="job-lat">Latitude *</label><input id="job-lat" type="number" step="any" min="-90" max="90" required value={values.lat} onChange={(e) => set('lat', e.target.value)} /></div>
          <div className="field"><label htmlFor="job-lng">Longitude *</label><input id="job-lng" type="number" step="any" min="-180" max="180" required value={values.lng} onChange={(e) => set('lng', e.target.value)} /></div>
          <div className="field"><label htmlFor="job-pallets">Pallets *</label><input id="job-pallets" type="number" min="0" max="100" step="1" required value={values.pallets} onChange={(e) => set('pallets', e.target.value)} /></div>
          <div className="field"><label htmlFor="job-window">Delivery window</label><input id="job-window" value={values.deliveryWindow} placeholder="08:00–12:00" onChange={(e) => set('deliveryWindow', e.target.value)} /></div>
        </div>
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn--primary" disabled={busy}>Create job</button></div>
      </form>
    </Modal>
  )
}

export function DispatchPage() {
  const { snapshot, data, connection, workspace, live, notify } = useApp()
  const names = useNames()
  const [vehicle, setVehicle] = useState('')
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [detail, setDetail] = useState<string | null>(null)
  const [editing, setEditing] = useState<Job | null>(null)
  const [mobileStatus, setMobileStatus] = useState<'all' | JobStatus>('all')

  const jobs = snapshot.jobs.filter((j) =>
    (!vehicle || j.vehicleId === vehicle) &&
    (!query.trim() || `${j.reference} ${j.customer} ${j.address} ${names.driver(j.driverId)}`.toLowerCase().includes(query.trim().toLowerCase())))
  const selected = snapshot.jobs.find((j) => j.id === detail)

  return (
    <div className="page">
      <PageHeader title="Dispatch board" subtitle="Delivery jobs by status. Each change records its time and location.">
        <SimulationControls />
        <button className="btn btn--primary" type="button" onClick={() => setCreating(true)} disabled={connection === 'disconnected'}>New job</button>
      </PageHeader>
      {connection === 'disconnected' && <p className="notice notice--warning">Not connected. <Link to="/settings">Connect to the fleet server</Link> to share jobs with drivers.</p>}
      <div className="toolbar">
        <input className="search" type="search" aria-label="Search jobs" placeholder="Search jobs…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Filter jobs by truck" value={vehicle} onChange={(e) => setVehicle(e.target.value)}>
          <option value="">All trucks</option>
          {data.vehicles.filter((v) => v.kind !== 'trailer').map((v) => <option key={v.id} value={v.id}>{v.fleetNo} · {v.registration}</option>)}
        </select>
        <select aria-label="Filter jobs by status" value={mobileStatus} onChange={(e) => setMobileStatus(e.target.value as typeof mobileStatus)}>
          <option value="all">All statuses</option>
          {JOB_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </select>
        {workspace === 'demo' && <button type="button" className="btn btn--ghost" onClick={() => { (live as DemoLiveClient).simulator.resumeAll(); notify('All demo trucks resumed automatic simulation.') }}>Resume automatic updates</button>}
      </div>
      <div className="board">
        {JOB_STATUSES.filter((s) => mobileStatus === 'all' || s === mobileStatus).map((s) => {
          const list = jobs.filter((j) => j.status === s)
          return (
            <section key={s} className={`board__column board__column--${s}`} aria-label={label(s)}>
              <header><Badge value={s} /><span className="count">{list.length}</span></header>
              {list.length === 0 && <div className="board__empty">No jobs</div>}
              {list.map((j) => {
                const last = j.history[j.history.length - 1]
                return (
                  <article className="job" key={j.id}>
                    <button type="button" className="job__open" onClick={() => setDetail(j.id)}>
                      <span className="job__ref">{j.reference}</span>
                      <b>{j.customer}</b>
                      <span className="small">{names.truck(j.vehicleId)} · {names.driver(j.driverId)}</span>
                      <span className="small muted">{j.pallets} pallets · {j.deliveryWindow || 'No window'}</span>
                      {last && <>
                        <span className="small muted">{formatDate(last.at)}</span>
                        <span className="small muted mono">{last.location ? `${last.location.lat.toFixed(4)}, ${last.location.lng.toFixed(4)}` : 'Location unavailable'}</span>
                      </>}
                    </button>
                    {!isTerminal(j.status) && <button type="button" className="btn btn--small" onClick={() => setEditing(j)}>Update status</button>}
                  </article>
                )
              })}
            </section>
          )
        })}
      </div>
      {snapshot.jobs.length === 0 && <Empty>No delivery jobs yet.</Empty>}
      {creating && <NewJobDialog onClose={() => setCreating(false)} />}
      {selected && (
        <Modal title={`${selected.reference} · ${selected.customer}`} onClose={() => setDetail(null)}>
          <div className="stack">
            <Panel>
              <p>{selected.address}</p>
              <p>{names.vehicle(selected.vehicleId)} · {names.driver(selected.driverId)} · {selected.pallets} pallets</p>
              <p className="muted small">Delivery window: {selected.deliveryWindow || '—'}</p>
              {!isTerminal(selected.status) && <div><button className="btn btn--primary" type="button" onClick={() => { setEditing(selected); setDetail(null) }}>Update status</button></div>}
            </Panel>
            <h3>Status history (Brisbane time)</h3>
            <JobHistory job={selected} />
          </div>
        </Modal>
      )}
      {editing && <TransitionDialog job={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
