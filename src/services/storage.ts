import { ConflictError } from '../domain/storage'
import type { Change, FleetStorage, Write } from '../domain/storage'
import { STORES, emptySnapshot } from '../domain/types'
import type { BaseEntity, FleetData, FleetSnapshot, StoreName } from '../domain/types'
import { newId } from './ids'

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

export function changeFor(w: Write): Change {
  return {
    id: newId(), store: w.store, recordId: w.value.id,
    operation: w.value.deletedAt ? 'archive' : w.expectedVersion === null ? 'create' : 'update',
    version: w.value.version, at: w.value.updatedAt, record: structuredClone(w.value),
  }
}

export const DB_VERSION = 1

export class IndexedDbStorage implements FleetStorage {
  readonly kind = 'indexeddb' as const
  private dbPromise: Promise<IDBDatabase> | null = null
  private listeners = new Set<() => void>()
  private channel: BroadcastChannel | null = null
  private readonly factory: IDBFactory
  readonly name: string

  constructor(name: string, factory: IDBFactory = indexedDB) {
    this.name = name
    this.factory = factory
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(name)
      this.channel.onmessage = () => this.emitLocal()
    }
  }

  private open(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      const p = new Promise<IDBDatabase>((resolve, reject) => {
        const r = this.factory.open(this.name, DB_VERSION)
        r.onupgradeneeded = () => {
          const db = r.result
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) {
              const os = db.createObjectStore(s, { keyPath: 'id' })
              os.createIndex('depotId', 'depotId')
              os.createIndex('updatedAt', 'updatedAt')
            }
          }
          if (!db.objectStoreNames.contains('_outbox')) db.createObjectStore('_outbox', { keyPath: 'seq', autoIncrement: true }).createIndex('id', 'id', { unique: true })
          if (!db.objectStoreNames.contains('_meta')) db.createObjectStore('_meta', { keyPath: 'key' })
        }
        r.onsuccess = () => {
          const db = r.result
          db.onversionchange = () => {
            db.close()
            this.dbPromise = null
          }
          resolve(db)
        }
        r.onerror = () => reject(r.error ?? new Error('Could not open IndexedDB'))
        r.onblocked = () => reject(new Error('Database upgrade blocked by another open tab'))
      })
      this.dbPromise = p
      p.catch(() => {
        if (this.dbPromise === p) this.dbPromise = null
      })
    }
    return this.dbPromise
  }

  private emitLocal() {
    for (const l of this.listeners) l()
  }
  private changed() {
    this.emitLocal()
    this.channel?.postMessage('changed')
  }

  async snapshot(): Promise<FleetSnapshot> {
    const db = await this.open()
    const tx = db.transaction([...STORES], 'readonly')
    const out = emptySnapshot()
    await Promise.all(STORES.map(async (s) => {
      const rows = await request<FleetData[typeof s][]>(tx.objectStore(s).getAll())
      setRows(out, s, rows.filter((r) => !r.deletedAt))
    }))
    return out
  }

  async get<K extends StoreName>(store: K, id: string): Promise<FleetData[K] | undefined> {
    const db = await this.open()
    const v = await request<FleetData[K] | undefined>(db.transaction(store, 'readonly').objectStore(store).get(id))
    return v && !v.deletedAt ? v : undefined
  }

  async commit(writes: Write[]): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([...new Set<string>([...writes.map((w) => w.store), '_outbox'])], 'readwrite')
    const completion = done(tx)
    completion.catch(() => undefined) // surfaced through the await below
    let failure: unknown = null
    try {
      await Promise.all(writes.map(async (w) => {
        const os = tx.objectStore(w.store)
        const current = await request<BaseEntity | undefined>(os.get(w.value.id))
        if ((current?.version ?? null) !== w.expectedVersion) throw new ConflictError()
        os.put(w.value)
        tx.objectStore('_outbox').add(changeFor(w))
      }))
    } catch (e) {
      failure = e
      try { tx.abort() } catch { /* already aborted */ }
    }
    try {
      await completion
    } catch (e) {
      throw failure ?? e
    }
    if (failure) throw failure
    this.changed()
  }

  async replaceAll(data: FleetSnapshot): Promise<void> {
    const db = await this.open()
    const tx = db.transaction([...STORES, '_outbox', '_meta'], 'readwrite')
    const completion = done(tx)
    try {
      tx.objectStore('_outbox').clear()
      for (const s of STORES) {
        const os = tx.objectStore(s)
        os.clear()
        for (const value of data[s]) {
          os.put(value)
          tx.objectStore('_outbox').add(changeFor({ store: s, value, expectedVersion: null } as Write))
        }
      }
      tx.objectStore('_meta').put({ key: 'initialised', value: true })
    } catch (e) {
      tx.abort()
      await completion.catch(() => undefined)
      throw e
    }
    await completion
    this.changed()
  }

  async isInitialised(): Promise<boolean> {
    const db = await this.open()
    return Boolean(await request(db.transaction('_meta', 'readonly').objectStore('_meta').get('initialised')))
  }

  async pendingChanges(): Promise<Change[]> {
    const db = await this.open()
    return request<Change[]>(db.transaction('_outbox', 'readonly').objectStore('_outbox').getAll())
  }

  async acknowledgeChanges(ids: string[]): Promise<void> {
    const db = await this.open()
    const tx = db.transaction('_outbox', 'readwrite')
    const completion = done(tx)
    const os = tx.objectStore('_outbox')
    await Promise.all(ids.map(async (id) => {
      const key = await request(os.index('id').getKey(id))
      if (key !== undefined) os.delete(key)
    }))
    await completion
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  close(): void {
    this.channel?.close()
    this.listeners.clear()
    void this.dbPromise?.then((db) => db.close())
    this.dbPromise = null
  }
}

function setRows<K extends StoreName>(out: FleetSnapshot, s: K, rows: FleetData[K][]): void {
  (out as unknown as Record<StoreName, unknown>)[s] = rows
}

/** In-memory adapter used by tests; also demonstrates that the service layer is storage-agnostic. */
export class MemoryStorage implements FleetStorage {
  readonly kind = 'memory' as const
  private data: FleetSnapshot = emptySnapshot()
  private changes: Change[] = []
  private initialised = false
  private listeners = new Set<() => void>()

  async snapshot(): Promise<FleetSnapshot> {
    const out = structuredClone(this.data)
    for (const s of STORES) setRows(out, s, out[s].filter((r) => !r.deletedAt))
    return out
  }
  async get<K extends StoreName>(store: K, id: string): Promise<FleetData[K] | undefined> {
    const v = (this.data[store] as FleetData[K][]).find((r) => r.id === id)
    return v && !v.deletedAt ? structuredClone(v) : undefined
  }
  async commit(writes: Write[]): Promise<void> {
    for (const w of writes) {
      const current = (this.data[w.store] as BaseEntity[]).find((r) => r.id === w.value.id)
      if ((current?.version ?? null) !== w.expectedVersion) throw new ConflictError()
    }
    for (const w of writes) {
      const rows = this.data[w.store] as BaseEntity[]
      const i = rows.findIndex((r) => r.id === w.value.id)
      const copy = structuredClone(w.value)
      if (i >= 0) rows[i] = copy
      else rows.push(copy)
      this.changes.push(changeFor(w))
    }
    this.listeners.forEach((l) => l())
  }
  async replaceAll(data: FleetSnapshot): Promise<void> {
    this.data = structuredClone(data)
    this.initialised = true
    this.changes = []
    for (const s of STORES) for (const value of data[s]) this.changes.push(changeFor({ store: s, value, expectedVersion: null } as Write))
    this.listeners.forEach((l) => l())
  }
  async isInitialised() { return this.initialised }
  async pendingChanges() { return structuredClone(this.changes) }
  async acknowledgeChanges(ids: string[]) { this.changes = this.changes.filter((c) => !ids.includes(c.id)) }
  subscribe(l: () => void) { this.listeners.add(l); return () => { this.listeners.delete(l) } }
  close() { this.listeners.clear() }
}
