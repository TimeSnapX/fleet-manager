import { useState } from 'react'
import { errorMessage, useApp } from '../app/AppContext'
import { checkAssignment, movementDelta, palletBalance } from '../domain/operations'
import type { PalletAccount, PalletMovement } from '../domain/types'
import { formatDate, label, money, num, today } from '../domain/time'
import { Badge, Modal, PageHeader, Panel, Stat } from '../ui/common'
import { RecordForm, RecordTable, useNames } from '../ui/records'

export function PalletsPage() {
  const { data, service, notify } = useApp()
  const names = useNames()
  const [account, setAccount] = useState('')
  const [edit, setEdit] = useState<PalletAccount | 'new' | null>(null)
  const [confirm, setConfirm] = useState<PalletMovement | null>(null)
  const [docket, setDocket] = useState('')
  const [error, setError] = useState('')
  const accounts = data.palletAccounts
  const totals = (provider: PalletAccount['provider']) => accounts.filter((a) => a.provider === provider)
    .reduce((s, a) => s + palletBalance(a, data.palletMovements).balance, 0)
  const hire = accounts.reduce((s, a) => s + palletBalance(a, data.palletMovements).dailyHire, 0)
  const pending = data.palletMovements.filter((m) => !m.confirmed).length
  const types: Record<PalletMovement['type'], string> = {
    received: 'Received onto account', transferred: 'Transferred to customer',
    returned: 'Returned to provider', adjustment: 'Adjustment',
  }

  return (
    <div className="page">
      <PageHeader title="Pallets" subtitle="Balances are the pallets on the operator's account. Unconfirmed transfers remain the operator's responsibility.">
        <button type="button" className="btn" onClick={() => setEdit('new')}>Add pallet account</button>
      </PageHeader>
      <div className="stats stats--4">
        <Stat label="CHEP balance" value={num(totals('CHEP'))} />
        <Stat label="Loscam balance" value={num(totals('Loscam'))} />
        <Stat label="Estimated daily hire" value={money(hire)} detail="At the rates entered for each account" />
        <Stat label="Unconfirmed movements" value={pending} tone={pending ? 'warning' : 'good'} />
      </div>
      <div className="cards">
        {accounts.map((a) => {
          const b = palletBalance(a, data.palletMovements)
          return (
            <section className={'panel pallet pallet--' + a.provider.toLowerCase()} key={a.id}>
              <div className="panel__head">
                <div><Badge value={a.provider} /><h2>{a.name}</h2></div>
                <button type="button" className="btn btn--small" onClick={() => setEdit(a)}>Edit</button>
              </div>
              <div className="pallet__balance">{num(b.balance)} <span>pallets</span></div>
              <dl className="pairs">
                <dt>Opening balance</dt><dd>{num(a.openingBalance)}</dd>
                <dt>Received</dt><dd>+{num(b.received)}</dd>
                <dt>Transferred to customers</dt><dd>−{num(b.transferred)}</dd>
                <dt>Returned to provider</dt><dd>−{num(b.returned)}</dd>
                <dt>Awaiting transfer confirmation</dt><dd>{num(b.pendingOut)}</dd>
                <dt>Estimated hire, 7 days</dt><dd>{money(b.dailyHire * 7)}</dd>
                <dt>Provider statement</dt><dd>{a.lastStatementBalance === null ? 'Not recorded' : num(a.lastStatementBalance) + ' (' + formatDate(a.lastStatementDate) + ')'}</dd>
              </dl>
              {b.statementDifference !== null && (
                <p className={'notice ' + (b.statementDifference === 0 ? 'notice--good' : 'notice--warning')}>
                  {b.statementDifference === 0 ? 'Matches provider statement.' : 'Statement differs by ' + (b.statementDifference > 0 ? '+' : '') + b.statementDifference + ' pallets. Check dockets.'}
                </p>
              )}
            </section>
          )
        })}
      </div>
      <Panel title="Pallet movements" actions={
        <select aria-label="Filter pallet account" value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">All accounts</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      }>
        <RecordTable store="palletMovements" rows={[...data.palletMovements].sort((a, b) => b.date.localeCompare(a.date) || Number(a.confirmed) - Number(b.confirmed))}
          filter={(m) => !account || m.accountId === account}
          {...(account ? { initial: { accountId: account } } : {})}
          addLabel="Record movement"
          columns={[
            { title: 'Date', render: (m) => formatDate(m.date) },
            { title: 'Provider', render: (m) => { const a = accounts.find((x) => x.id === m.accountId); return a ? <Badge value={a.provider} /> : '—' } },
            { title: 'Movement', render: (m) => types[m.type] },
            { title: 'Quantity', render: (m) => { const d = movementDelta(m); return m.confirmed ? <b className={d < 0 ? '' : 'text-good'}>{(d > 0 ? '+' : '') + d}</b> : <span>{m.quantity}</span> } },
            { title: 'Counterparty', render: (m) => <>{m.counterparty}{m.vehicleId && <div className="small muted">{names.truck(m.vehicleId)}</div>}</> },
            { title: 'Docket', render: (m) => <>{m.docket || '—'}{m.notes && <div className="small muted">{m.notes}</div>}</> },
            { title: 'Status', render: (m) => m.confirmed ? <Badge value="confirmed" /> : <button type="button" className="btn btn--small" onClick={() => { setConfirm(m); setDocket(m.docket); setError('') }}>Confirm</button> },
          ]} />
      </Panel>
      {edit && <RecordForm store="palletAccounts" {...(edit !== 'new' ? { record: edit } : {})} onClose={() => setEdit(null)} />}
      {confirm && <Modal title="Confirm pallet movement" onClose={() => setConfirm(null)}>
        <form className="form" onSubmit={async (e) => {
          e.preventDefault()
          try {
            await service.update('palletMovements', confirm.id, { confirmed: true, docket: docket.trim() }, confirm.version)
            notify('Pallet movement confirmed.')
            setConfirm(null)
          } catch (err) { setError(errorMessage(err)) }
        }}>
          <p>{label(confirm.type)} · {confirm.quantity} pallets · {confirm.counterparty}</p>
          <div className="field"><label htmlFor="confirm-docket">Docket reference *</label><input id="confirm-docket" required value={docket} onChange={(e) => setDocket(e.target.value)} /></div>
          {error && <p className="notice notice--critical" role="alert">{error}</p>}
          <div className="form__actions"><span className="spacer" /><button type="button" className="btn" onClick={() => setConfirm(null)}>Cancel</button><button className="btn btn--primary">Confirm</button></div>
        </form>
      </Modal>}
    </div>
  )
}

export function RunsPage() {
  const { data, now } = useApp()
  const names = useNames()
  const [date, setDate] = useState(today(now))
  return (
    <div className="page">
      <PageHeader title="Run allocation" subtitle="Assign drivers, trucks, trailers and pallet jacks. Licence, availability, vehicle and overlap conflicts block an assignment.">
        <input type="date" aria-label="Run date" value={date} onChange={(e) => setDate(e.target.value)} />
      </PageHeader>
      <Panel>
        <RecordTable store="assignments" rows={[...data.assignments].sort((a, b) => a.startTime.localeCompare(b.startTime))}
          filter={(a) => !date || a.date === date} initial={{ date: date || today(now) }} addLabel="Add run"
          columns={[
            { title: 'Run', render: (a) => <><b>{a.runName}</b><div className="small muted">{formatDate(a.date)} · {a.startTime}–{a.endTime}</div></> },
            { title: 'Driver', render: (a) => names.driver(a.driverId) },
            { title: 'Truck / trailer', render: (a) => <>{names.vehicle(a.vehicleId)}{a.trailerId && <div className="small muted">{names.vehicle(a.trailerId)}</div>}</> },
            { title: 'Pallet jack', render: (a) => data.palletJacks.find((j) => j.id === a.jackId)?.assetNo ?? '—' },
            { title: 'Status', render: (a) => <Badge value={a.status} /> },
            { title: 'Checks', render: (a) => {
              const c = checkAssignment(a, data, now, a.id)
              return c.errors.length || c.warnings.length
                ? <ul className="alert-list">{c.errors.map((e) => <li className="text-critical" key={e}>{e}</li>)}{c.warnings.map((e) => <li className="text-warning" key={e}>{e}</li>)}</ul>
                : <span className="muted">Clear</span>
            } },
          ]} />
      </Panel>
    </div>
  )
}

export function EquipmentPage() {
  const { data, service, notify, now } = useApp()
  const names = useNames()
  const jacks = data.palletJacks
  return (
    <div className="page">
      <PageHeader title="Pallet jacks" subtitle="Equipment assigned to trucks and the end-of-shift charging status." />
      <div className="stats stats--4">
        <Stat label="Electric jacks" value={jacks.filter((j) => j.kind === 'electric' && j.status !== 'retired').length} />
        <Stat label="Charged" value={jacks.filter((j) => j.chargeState === 'charged').length} tone="good" />
        <Stat label="Charging" value={jacks.filter((j) => j.chargeState === 'charging').length} />
        <Stat label="Needs charging" value={jacks.filter((j) => j.chargeState === 'needs_charge').length} tone="warning" />
      </div>
      <Panel>
        <RecordTable store="palletJacks" rows={jacks} columns={[
          { title: 'Asset', render: (j) => <b>{j.assetNo}</b> },
          { title: 'Type', render: (j) => label(j.kind) },
          { title: 'Truck', render: (j) => j.vehicleId ? names.vehicle(j.vehicleId) : 'Depot' },
          { title: 'Status', render: (j) => <><Badge value={j.status} />{j.notes && <div className="small muted">{j.notes}</div>}</> },
          { title: 'Charging', render: (j) => j.kind === 'manual' ? '—' : (
            <select aria-label={'Charging state for ' + j.assetNo} value={j.chargeState} onChange={(e) => {
              service.setJackCharge(j.id, e.target.value as typeof j.chargeState).then(() => notify(j.assetNo + ' charging status updated.')).catch((err) => notify(errorMessage(err), 'error'))
            }}>
              <option value="charged">Charged</option><option value="charging">Charging</option><option value="needs_charge">Needs charging</option>
            </select>
          ) },
          { title: 'Next service', render: (j) => j.nextServiceDate ? <span className={j.nextServiceDate < today(now) ? 'text-critical' : ''}>{formatDate(j.nextServiceDate)}</span> : '—' },
        ]} />
      </Panel>
    </div>
  )
}

export function IncidentsPage() {
  const { data } = useApp()
  const names = useNames()
  return (
    <div className="page">
      <PageHeader title="Incidents and damage" subtitle="Record incidents and follow-up actions. Report notifiable workplace incidents to the relevant authority as well." />
      <Panel>
        <RecordTable store="incidents" rows={[...data.incidents].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))} columns={[
          { title: 'Occurred', render: (i) => formatDate(i.occurredAt) },
          { title: 'Type', render: (i) => label(i.type) },
          { title: 'Vehicle / driver', render: (i) => <>{names.vehicle(i.vehicleId)}<div className="small muted">{names.driver(i.driverId)}</div></> },
          { title: 'Details', render: (i) => <>{i.description}<div className="small muted">{i.location}</div>{i.actions && <div className="small">Action: {i.actions}</div>}</> },
          { title: 'Cost', render: (i) => money(i.cost) },
          { title: 'Status', render: (i) => <Badge value={i.status} /> },
        ]} />
      </Panel>
    </div>
  )
}
