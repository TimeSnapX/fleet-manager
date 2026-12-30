import { useState, type FormEvent } from 'react'
import { errorMessage, useApp } from '../app/AppContext'
import type { CheckResult, Defect } from '../domain/types'
import { PRESTART_ITEMS } from '../domain/operations'
import { formatDate, label, money, num, today } from '../domain/time'
import { Badge, Empty, Modal, PageHeader, Panel, Stat } from '../ui/common'
import { useNames } from '../ui/records'

function PreStartForm({ onClose }: { onClose(): void }) {
  const { data, service, notify, now } = useApp()
  const [vehicleId, setVehicle] = useState('')
  const [trailerId, setTrailer] = useState('')
  const [driverId, setDriver] = useState('')
  const [odo, setOdo] = useState('')
  const [results, setResults] = useState<Record<string, CheckResult | ''>>({})
  const [failures, setFailures] = useState<Record<string, { severity: Defect['severity']; description: string }>>({})
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function chooseVehicle(id: string) {
    setVehicle(id)
    const v = data.vehicles.find((x) => x.id === id)
    setOdo(v ? String(v.odometerKm) : '')
    const a = data.assignments.find((x) => x.vehicleId === id && x.date === today(now) && (x.status === 'active' || x.status === 'planned'))
    setTrailer(a?.trailerId ?? '')
    if (a) setDriver(a.driverId)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (PRESTART_ITEMS.some((i) => !results[i.key])) { setError('Answer every checklist item.'); return }
    if (odo.trim() === '') { setError('Enter the odometer reading.'); return }
    setBusy(true)
    try {
      const check = await service.submitPreStart({
        vehicleId, trailerId: trailerId || null, driverId, odometerKm: Number(odo),
        items: PRESTART_ITEMS.map((i) => ({ ...i, result: results[i.key] as CheckResult })),
        failures, notes,
      })
      notify(check.result === 'pass' ? 'Pre-start check saved: passed.' : 'Pre-start check saved and defects raised.')
      onClose()
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }

  return (
    <Modal title="New pre-start check" onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <div className="field"><label htmlFor="ps-vehicle">Vehicle *</label>
            <select id="ps-vehicle" required value={vehicleId} onChange={(e) => chooseVehicle(e.target.value)}>
              <option value="">Choose…</option>
              {data.vehicles.filter((v) => v.status !== 'retired').map((v) => <option key={v.id} value={v.id}>{v.fleetNo} · {v.registration}{v.status === 'off_road' ? ' (off road)' : ''}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="ps-driver">Driver *</label>
            <select id="ps-driver" required value={driverId} onChange={(e) => setDriver(e.target.value)}>
              <option value="">Choose…</option>
              {data.drivers.filter((d) => d.status !== 'inactive').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="ps-trailer">Trailer</label>
            <select id="ps-trailer" value={trailerId} onChange={(e) => setTrailer(e.target.value)}>
              <option value="">None</option>
              {data.vehicles.filter((v) => v.kind === 'trailer' && v.status !== 'retired' && v.id !== vehicleId).map((v) => <option key={v.id} value={v.id}>{v.fleetNo} · {v.registration}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="ps-odo">Odometer (km) *</label><input id="ps-odo" type="number" min="0" step="1" required value={odo} onChange={(e) => setOdo(e.target.value)} /></div>
        </div>
        <div className="toolbar"><button type="button" className="btn btn--small" onClick={() => setResults((old) => Object.fromEntries(PRESTART_ITEMS.map((i) => [i.key, old[i.key] || 'pass'])))}>Mark remaining items as pass</button></div>
        <div className="checklist">
          {PRESTART_ITEMS.map((i) => (
            <fieldset key={i.key} className="check">
              <legend>{i.label}</legend>
              <div className="check__options">
                {(['pass', 'fail', 'na'] as const).map((r) => (
                  <label key={r} className={`check__option check__option--${r} ${results[i.key] === r ? 'is-on' : ''}`}>
                    <input type="radio" name={'check-' + i.key} value={r} checked={results[i.key] === r} onChange={() => setResults((o) => ({ ...o, [i.key]: r }))} />
                    {label(r)}
                  </label>
                ))}
              </div>
              {results[i.key] === 'fail' && (
                <div className="check__failure">
                  <select aria-label={`Severity: ${i.label}`} value={failures[i.key]?.severity ?? 'minor'} onChange={(e) => setFailures((o) => ({ ...o, [i.key]: { description: o[i.key]?.description ?? '', severity: e.target.value as Defect['severity'] } }))}>
                    <option value="minor">Minor — vehicle may stay in use</option>
                    <option value="major">Major — take off road</option>
                    <option value="critical">Critical — take off road</option>
                  </select>
                  <input aria-label={`Problem: ${i.label}`} placeholder="Describe the problem" value={failures[i.key]?.description ?? ''} onChange={(e) => setFailures((o) => ({ ...o, [i.key]: { severity: o[i.key]?.severity ?? 'minor', description: e.target.value } }))} />
                </div>
              )}
            </fieldset>
          ))}
        </div>
        {trailerId && <p className="hint">Failures recorded here apply to the selected vehicle. To report a separate trailer fault, start a check for the trailer itself.</p>}
        <div className="field"><label htmlFor="ps-notes">Notes</label><textarea id="ps-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn--primary" disabled={busy}>Submit check</button></div>
      </form>
    </Modal>
  )
}

function ReportDefect({ onClose }: { onClose(): void }) {
  const { data, service, notify } = useApp()
  const [v, setV] = useState({ vehicleId: '', driverId: '', category: PRESTART_ITEMS[0]?.label ?? 'Other', severity: 'minor' as Defect['severity'], description: '', reportedBy: '' })
  const [error, setError] = useState('')
  const set = (k: keyof typeof v, value: string) => setV((o) => ({ ...o, [k]: value }))
  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      await service.reportDefect({ ...v, driverId: v.driverId || null })
      notify('Defect reported.')
      onClose()
    } catch (err) { setError(errorMessage(err)) }
  }
  return (
    <Modal title="Report defect" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <div className="form-grid">
          <div className="field"><label htmlFor="df-vehicle">Vehicle *</label><select id="df-vehicle" required value={v.vehicleId} onChange={(e) => set('vehicleId', e.target.value)}><option value="">Choose…</option>{data.vehicles.filter((x) => x.status !== 'retired').map((x) => <option key={x.id} value={x.id}>{x.fleetNo} · {x.registration}</option>)}</select></div>
          <div className="field"><label htmlFor="df-category">Category</label><select id="df-category" value={v.category} onChange={(e) => set('category', e.target.value)}>{PRESTART_ITEMS.map((i) => <option key={i.key}>{i.label}</option>)}<option>Other</option></select></div>
          <div className="field"><label htmlFor="df-severity">Severity</label><select id="df-severity" value={v.severity} onChange={(e) => set('severity', e.target.value)}><option value="minor">Minor</option><option value="major">Major — take off road</option><option value="critical">Critical — take off road</option></select></div>
          <div className="field"><label htmlFor="df-driver">Driver</label><select id="df-driver" value={v.driverId} onChange={(e) => {
            const d = data.drivers.find((x) => x.id === e.target.value)
            setV((o) => ({ ...o, driverId: e.target.value, reportedBy: d?.name ?? o.reportedBy }))
          }}><option value="">None</option>{data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          <div className="field field--wide"><label htmlFor="df-by">Reported by *</label><input id="df-by" required value={v.reportedBy} onChange={(e) => set('reportedBy', e.target.value)} /></div>
          <div className="field field--wide"><label htmlFor="df-description">Description *</label><textarea id="df-description" required rows={3} value={v.description} onChange={(e) => set('description', e.target.value)} /></div>
        </div>
        {error && <p className="notice notice--critical" role="alert">{error}</p>}
        <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn--primary">Report defect</button></div>
      </form>
    </Modal>
  )
}

type Action = 'start' | 'repair' | 'signoff' | 'reject'
const ACTION_LABEL: Record<Action, string> = { start: 'Start repair', repair: 'Record repair', signoff: 'Sign off', reject: 'Send back to repair' }

function DefectDialog({ id, onClose }: { id: string; onClose(): void }) {
  const { data, service, notify } = useApp()
  const names = useNames()
  const d = data.defects.find((x) => x.id === id)
  const [action, setAction] = useState<Action | null>(null)
  const [by, setBy] = useState('')
  const [note, setNote] = useState('')
  const [cost, setCost] = useState('')
  const [error, setError] = useState('')
  if (!d) return null
  const available: Action[] = d.status === 'open' ? ['start'] : d.status === 'in_repair' ? ['repair'] : d.status === 'awaiting_signoff' ? ['signoff', 'reject'] : []

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!action || !d) return
    try {
      await service.progressDefect(d.id, action, { by, note, ...(action === 'repair' && cost !== '' ? { cost: Number(cost) } : {}) })
      notify('Defect updated.')
      setAction(null); setNote(''); setBy(''); setCost(''); setError('')
    } catch (err) { setError(errorMessage(err)) }
  }

  return (
    <Modal title={`Defect · ${names.vehicle(d.vehicleId)}`} onClose={onClose}>
      <div className="stack">
        <div className="toolbar"><Badge value={d.severity} /><Badge value={d.status} /></div>
        <p><b>{d.category}</b><br />{d.description}</p>
        <ol className="timeline">{d.history.map((h, i) => (
          <li key={i}><Badge value={h.status} /><div><div>{formatDate(h.at)} · {h.by}</div>{h.note && <div className="small muted">{h.note}</div>}</div></li>
        ))}</ol>
        {d.cost > 0 && <p>Repair cost: {money(d.cost)}</p>}
        {!action && available.length > 0 && <div className="actions">{available.map((a) => <button type="button" key={a} className={'btn ' + (a === 'reject' ? '' : 'btn--primary')} onClick={() => setAction(a)}>{ACTION_LABEL[a]}</button>)}</div>}
        {action && <form className="form" onSubmit={submit}>
          <div className="field"><label htmlFor="act-by">{action === 'signoff' || action === 'reject' ? 'Manager name' : 'Mechanic or workshop'} *</label><input id="act-by" required value={by} onChange={(e) => setBy(e.target.value)} /></div>
          <div className="field"><label htmlFor="act-note">{action === 'repair' ? 'Repair details *' : action === 'reject' ? 'Reason *' : 'Notes'}</label><textarea id="act-note" rows={3} required={action === 'repair' || action === 'reject'} value={note} onChange={(e) => setNote(e.target.value)} /></div>
          {action === 'repair' && <div className="field"><label htmlFor="act-cost">Repair cost ($)</label><input id="act-cost" type="number" min="0" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} /></div>}
          {error && <p className="notice notice--critical" role="alert">{error}</p>}
          <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={() => setAction(null)}>Cancel</button><button type="submit" className="btn btn--primary">{ACTION_LABEL[action]}</button></div>
        </form>}
      </div>
    </Modal>
  )
}

export function ChecksPage() {
  const { data } = useApp()
  const names = useNames()
  const [modal, setModal] = useState<'check' | 'defect' | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [tab, setTab] = useState<'defects' | 'checks'>('defects')
  const [showClosed, setShowClosed] = useState(false)
  const defects = [...data.defects].sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
  const checks = [...data.preStartChecks].sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
  const shown = defects.filter((d) => showClosed || d.status !== 'closed')

  return (
    <div className="page">
      <PageHeader title="Checks and defects" subtitle="Daily pre-start checks. Major and critical defects keep a vehicle off road until the repair is signed off.">
        <button type="button" className="btn" onClick={() => setModal('defect')}>Report defect</button>
        <button type="button" className="btn btn--primary" onClick={() => setModal('check')}>New pre-start check</button>
      </PageHeader>
      <div className="stats stats--4">
        <Stat label="Open defects" value={defects.filter((d) => d.status === 'open').length} />
        <Stat label="In repair" value={defects.filter((d) => d.status === 'in_repair').length} tone="warning" />
        <Stat label="Awaiting sign-off" value={defects.filter((d) => d.status === 'awaiting_signoff').length} tone="warning" />
        <Stat label="Pre-start checks" value={checks.length} detail={`${checks.filter((c) => c.result === 'fail').length} with faults`} />
      </div>
      <div className="subtabs" role="tablist">
        <button role="tab" aria-selected={tab === 'defects'} onClick={() => setTab('defects')}>Defects</button>
        <button role="tab" aria-selected={tab === 'checks'} onClick={() => setTab('checks')}>Pre-start history</button>
      </div>
      {tab === 'defects' ? <Panel actions={<label className="inline"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed defects</label>} title="Defect register">
        {shown.length === 0 ? <Empty>No defects to show.</Empty> : <div className="table-wrap"><table className="table">
          <thead><tr><th>Vehicle</th><th>Defect</th><th>Severity</th><th>Status</th><th>Reported</th><th></th></tr></thead>
          <tbody>{shown.map((d) => <tr key={d.id}>
            <td data-label="Vehicle"><b>{names.vehicle(d.vehicleId)}</b></td>
            <td data-label="Defect">{d.description}<div className="small muted">{d.category}</div></td>
            <td data-label="Severity"><Badge value={d.severity} /></td>
            <td data-label="Status"><Badge value={d.status} /></td>
            <td data-label="Reported">{formatDate(d.reportedAt)}<div className="small muted">{names.driver(d.driverId)}</div></td>
            <td className="table__actions"><button type="button" className="btn btn--small" onClick={() => setSelected(d.id)}>{d.status === 'closed' ? 'View' : 'Manage'}</button></td>
          </tr>)}</tbody>
        </table></div>}
      </Panel> : <Panel title="Pre-start history">
        {checks.length === 0 ? <Empty>No pre-start checks yet.</Empty> : <div className="table-wrap"><table className="table">
          <thead><tr><th>Time</th><th>Vehicle</th><th>Driver</th><th>Odometer</th><th>Result</th><th>Details</th></tr></thead>
          <tbody>{checks.map((c) => <tr key={c.id}>
            <td data-label="Time">{formatDate(c.checkedAt)}</td>
            <td data-label="Vehicle">{names.vehicle(c.vehicleId)}{c.trailerId && <div className="small muted">+ {names.truck(c.trailerId)}</div>}</td>
            <td data-label="Driver">{names.driver(c.driverId)}</td>
            <td data-label="Odometer">{num(c.odometerKm)} km</td>
            <td data-label="Result"><Badge value={c.result} /></td>
            <td data-label="Details"><details><summary>{c.items.filter((i) => i.result === 'fail').length} failed of {c.items.length}</summary><ul>{c.items.map((i) => <li key={i.key}>{i.label}: {label(i.result)}</li>)}</ul>{c.notes && <p>{c.notes}</p>}</details></td>
          </tr>)}</tbody>
        </table></div>}
      </Panel>}
      {modal === 'check' && <PreStartForm onClose={() => setModal(null)} />}
      {modal === 'defect' && <ReportDefect onClose={() => setModal(null)} />}
      {selected && <DefectDialog id={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}
