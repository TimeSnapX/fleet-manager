import type { FleetStorage } from '../domain/storage'
import { STORES, emptySnapshot } from '../domain/types'
import type { BaseEntity, StoreName } from '../domain/types'
import type { RemoteApi } from './live'

interface RemoteRecord { store: StoreName; id: string; revision: number; record: BaseEntity }
interface SyncBase { scope: string; revisions: Record<string, { revision: number; json: string }> }

const KEY = 'fleet-manager-register-sync'

function load(scope: string): SyncBase {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as SyncBase | null
    if (b && b.scope === scope) return b
  } catch { /* start fresh */ }
  return { scope, revisions: {} }
}
function save(b: SyncBase) {
  localStorage.setItem(KEY, JSON.stringify(b))
}
const keyOf = (store: string, id: string) => store + ':' + id

/**
 * Manual, conflict-checked synchronisation of the operational fleet register.
 * Live positions and jobs use the separate real-time connection.
 */
export class RegistrySync {
  private readonly storage: FleetStorage
  private readonly api: RemoteApi
  private readonly scope: string

  constructor(storage: FleetStorage, api: RemoteApi, depot: string) {
    this.storage = storage
    this.api = api
    this.scope = api.baseUrl + '|' + depot
  }

  private async changes() {
    const remote = await this.api.call<{ revision: number; records: RemoteRecord[] }>('/api/registry')
    const server = new Map(remote.records.map((r) => [keyOf(r.store, r.id), r]))
    const local = await this.storage.snapshot()
    const pending = await this.storage.pendingChanges()
    const desired = new Map<string, { store: StoreName; record: BaseEntity }>()
    for (const s of STORES) for (const r of local[s]) desired.set(keyOf(s, r.id), { store: s, record: r })
    // Archived local records are known through the outbox.
    for (const c of pending) {
      if (c.operation === 'archive') desired.set(keyOf(c.store, c.recordId), { store: c.store, record: c.record })
    }
    const base = load(this.scope)
    const writes: { store: StoreName; record: BaseEntity; baseRevision: number | null }[] = []
    const conflicts: string[] = []
    for (const [key, item] of desired) {
      const r = server.get(key)
      const b = base.revisions[key]
      if (r && JSON.stringify(r.record) === JSON.stringify(item.record)) continue
      if (r) {
        if (b && b.revision === r.revision) {
          if (b.json === JSON.stringify(item.record)) continue
          writes.push({ ...item, baseRevision: r.revision })
        } else conflicts.push(key)
      } else {
        if (b) conflicts.push(key)
        else if (!item.record.deletedAt) writes.push({ ...item, baseRevision: null })
      }
    }
    // Records changed on the server since the last sync, but unchanged locally, should not be overwritten.
    return { writes, conflicts, base, remote, pending }
  }

  async upload(): Promise<number> {
    const { writes, conflicts, base, pending } = await this.changes()
    if (conflicts.length) {
      throw new Error(conflicts.length + ' record(s) differ on the server and this device (for example ' + conflicts[0] + '). Download the shared register to use the server copy, or export a backup first.')
    }
    for (let i = 0; i < writes.length; i += 40) {
      const batch = writes.slice(i, i + 40)
      await this.api.call('/api/registry', { method: 'POST', body: { writes: batch } })
      const latest = await this.api.call<{ records: RemoteRecord[] }>('/api/registry')
      const map = new Map(latest.records.map((r) => [keyOf(r.store, r.id), r]))
      for (const w of batch) {
        const key = keyOf(w.store, w.record.id)
        const r = map.get(key)
        if (r) base.revisions[key] = { revision: r.revision, json: JSON.stringify(r.record) }
      }
      save(base)
    }
    await this.storage.acknowledgeChanges(pending.map((c) => c.id))
    return writes.length
  }

  async download(): Promise<number> {
    const remote = await this.api.call<{ records: RemoteRecord[] }>('/api/registry')
    const out = emptySnapshot()
    const base: SyncBase = { scope: this.scope, revisions: {} }
    let count = 0
    for (const r of remote.records) {
      if (r.record.deletedAt) continue
      ;(out[r.store] as BaseEntity[]).push(r.record)
      base.revisions[keyOf(r.store, r.id)] = { revision: r.revision, json: JSON.stringify(r.record) }
      count++
    }
    await this.storage.replaceAll(out)
    const pending = await this.storage.pendingChanges()
    await this.storage.acknowledgeChanges(pending.map((c) => c.id))
    save(base)
    return count
  }
}
