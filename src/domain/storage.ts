import type { BaseEntity, FleetData, FleetSnapshot, StoreName } from './types'

/**
 * Persistence boundary. UI and services depend only on this interface.
 * The IndexedDB adapter is local; a future backend adapter can implement the same contract.
 */
export type Write = {
  [K in StoreName]: { store: K; value: FleetData[K]; expectedVersion: number | null }
}[StoreName]

export interface Change {
  seq?: number
  id: string
  store: StoreName
  recordId: string
  operation: 'create' | 'update' | 'archive'
  version: number
  at: string
  record: BaseEntity
}

export class ConflictError extends Error {
  constructor(message = 'This record changed in another window. Close the form and try again.') {
    super(message)
    this.name = 'ConflictError'
  }
}

export interface FleetStorage {
  readonly kind: 'indexeddb' | 'memory' | 'remote'
  /** All active records, excluding archived ones. */
  snapshot(): Promise<FleetSnapshot>
  get<K extends StoreName>(store: K, id: string): Promise<FleetData[K] | undefined>
  /** Atomically save records and append their changes to the sync outbox. */
  commit(writes: Write[]): Promise<void>
  /** Replace all fleet data atomically, for seeding or restoring a backup. */
  replaceAll(data: FleetSnapshot): Promise<void>
  isInitialised(): Promise<boolean>
  pendingChanges(): Promise<Change[]>
  acknowledgeChanges(ids: string[]): Promise<void>
  subscribe(listener: () => void): () => void
  close(): void
}
