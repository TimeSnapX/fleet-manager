// Integration check against a running LOCAL Worker only.
import fs from 'node:fs'
import assert from 'node:assert/strict'

const base = 'http://127.0.0.1:8787'
const raw = fs.readFileSync(new URL('../worker/.dev.vars', import.meta.url), 'utf8')
const creds = JSON.parse(raw.trim().replace(/^AUTH_TOKENS='/, '').replace(/'$/, ''))
const manager = creds.find((c) => c.role === 'manager').token
const driver = creds.find((c) => c.role === 'driver').token

async function call(path, token, body) {
  const r = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: r.status, data: await r.json() }
}

assert.equal((await call('/api/snapshot')).status, 401)
assert.equal((await call('/api/snapshot', 'x'.repeat(32))).status, 401)

const messages = []
const ws = new WebSocket('ws://127.0.0.1:8787/api/live', ['fleet-manager', 'bearer.' + manager])
ws.onmessage = (e) => messages.push(JSON.parse(String(e.data)))
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })

const id = 'test-' + crypto.randomUUID()
const location = { lat: -27.43, lng: 153.08, accuracyM: 5 }
const job = {
  id, reference: 'TEST-1', customer: 'Local test', address: 'Local test address',
  destination: { lat: -27.5, lng: 153.0 }, vehicleId: 'truck-01', driverId: 'driver-01',
  assignmentId: null, pallets: 2, deliveryWindow: '', location: null, locationSource: 'unavailable',
}
assert.equal((await call('/api/jobs', driver, job)).status, 403)
assert.equal((await call('/api/jobs', manager, job)).status, 201)

const point = {
  vehicleId: 'truck-01', driverId: 'driver-01', ...location, speedKmh: 40, headingDeg: 90,
  recordedAt: new Date().toISOString(), source: 'phone', provider: 'phone', ended: false,
}
assert.equal((await call('/api/telemetry', driver, { points: [point] })).status, 403)
assert.equal((await call('/api/telemetry', driver, { points: [point], privacyAcknowledged: true })).status, 200)
assert.equal((await call('/api/telemetry', driver, { points: [{ ...point, vehicleId: 'truck-02' }], privacyAcknowledged: true })).status, 403)

const transition = {
  eventId: crypto.randomUUID(), jobId: id, to: 'en_route', expectedVersion: 1,
  at: new Date().toISOString(), location, locationSource: 'phone', note: '',
}
const changed = await call('/api/transitions', driver, transition)
assert.equal(changed.status, 200, JSON.stringify(changed.data))
assert.equal(changed.data.history.length, 2)
assert.equal((await call('/api/transitions', driver, { ...transition, eventId: crypto.randomUUID(), to: 'complete', expectedVersion: 2 })).status, 409)

await new Promise((r) => setTimeout(r, 300))
for (const type of ['snapshot', 'job', 'positions']) assert(messages.some((m) => m.type === type), 'missing websocket ' + type)

const now = new Date().toISOString()
const record = {
  id: 'test-' + crypto.randomUUID(), organisationId: 'fleet-manager', depotId: 'eagle-farm',
  createdAt: now, updatedAt: now, version: 1, deletedAt: null, demo: false, name: 'Local test driver',
}
const up = await call('/api/registry', manager, { writes: [{ store: 'drivers', record, baseRevision: null }] })
assert.equal(up.status, 200, JSON.stringify(up.data))
assert.equal((await call('/api/registry', manager, { writes: [{ store: 'drivers', record, baseRevision: null }] })).status, 409)
assert.equal((await call('/api/registry', driver, { writes: [] })).status, 403)
const registry = await call('/api/registry', driver)
assert(!registry.data.records.some((r) => r.id === record.id))

const cancel = await call('/api/transitions', manager, {
  ...transition, eventId: crypto.randomUUID(), to: 'cancelled', expectedVersion: 2,
  at: new Date().toISOString(), note: 'Local integration test finished',
})
assert.equal(cancel.status, 200)
ws.close()
console.log('Local Worker integration checks passed.')
