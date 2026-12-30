/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { emptySnapshot } from '../domain/types'
import type { FleetSnapshot } from '../domain/types'
import { FleetService } from '../services/fleet'
import { IndexedDbStorage } from '../services/storage'
import { createDemoData } from '../services/seed'
import { FleetSimulator } from '../services/simulator'
import { DemoLiveClient, RemoteApi, RemoteLiveClient } from '../services/live'
import type { ConnectionState, LiveClient, Session } from '../services/live'
import type { LiveSnapshot } from '../domain/live'

export type Workspace = 'demo' | 'operational'
interface Connection { baseUrl: string; session: Session; client: RemoteLiveClient }

export interface AppContextValue {
  workspace: Workspace
  setWorkspace(w: Workspace): void
  data: FleetSnapshot
  service: FleetService
  live: LiveClient
  snapshot: LiveSnapshot
  connection: ConnectionState
  remote: Connection | null
  connect(baseUrl: string, token: string): Promise<void>
  disconnect(): void
  now: number
  resetDemo(): Promise<void>
  notify(message: string, kind?: 'ok' | 'error'): void
}

const Ctx = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useApp must be used inside AppProvider')
  return v
}

let initialising: Promise<unknown> = Promise.resolve()

function initialWorkspace(): Workspace {
  try {
    return localStorage.getItem('fleet-manager-workspace') === 'operational' ? 'operational' : 'demo'
  } catch { return 'demo' }
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function openService(workspace: Workspace): Promise<FleetService> {
  // Serialise startup, including React StrictMode's repeated effects.
  const task = initialising.then(async () => {
    const storage = new IndexedDbStorage('fleet-manager-' + workspace)
    try {
      if (!(await storage.isInitialised())) {
        await storage.replaceAll(workspace === 'demo' ? createDemoData() : emptySnapshot())
      }
      return new FleetService(storage, { demo: workspace === 'demo' })
    } catch (e) {
      storage.close()
      throw e
    }
  })
  initialising = task.catch(() => undefined)
  return task
}

const disconnected = emptyRemote()
function emptyRemote(): LiveClient {
  const state: LiveSnapshot = { revision: 0, positions: [], jobs: [] }
  const fail = async (): Promise<never> => { throw new Error('Connect to the fleet server in Settings first.') }
  return {
    mode: 'remote', getSnapshot: () => state, getConnection: () => 'disconnected',
    subscribe: () => () => undefined, createJob: fail, transition: fail, report: fail, close: () => undefined,
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [workspace, setWs] = useState<Workspace>(initialWorkspace)
  const [service, setService] = useState<FleetService | null>(null)
  const [data, setData] = useState<FleetSnapshot>(emptySnapshot)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [demoLive] = useState(() => new DemoLiveClient(new FleetSimulator()))
  const [remote, setRemote] = useState<Connection | null>(null)
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'error' } | null>(null)

  useEffect(() => {
    let cancelled = false
    let opened: FleetService | null = null
    let unsubscribe: (() => void) | undefined
    let seq = 0
    openService(workspace).then(async (s) => {
      opened = s
      if (cancelled) { s.storage.close(); return }
      const refresh = async () => {
        const n = ++seq
        const snap = await s.storage.snapshot()
        if (!cancelled && n === seq) setData(snap)
      }
      unsubscribe = s.storage.subscribe(() => { refresh().catch((e) => setError(errorMessage(e))) })
      await refresh()
      if (!cancelled) setService(s)
    }).catch((e) => { if (!cancelled) setError(errorMessage(e)) })
    return () => {
      cancelled = true
      unsubscribe?.()
      opened?.storage.close()
    }
  }, [workspace])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000)
    const visible = () => setNow(Date.now())
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), toast.kind === 'error' ? 7000 : 3500)
    return () => clearTimeout(t)
  }, [toast])

  const notify = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => setToast({ message, kind }), [])

  const setWorkspace = useCallback((w: Workspace) => {
    if (w === workspace) return
    try { localStorage.setItem('fleet-manager-workspace', w) } catch { /* keep in memory */ }
    setService(null)
    setData(emptySnapshot())
    setError(null)
    setWs(w)
  }, [workspace])

  const disconnect = useCallback(() => {
    setRemote((r) => { r?.client.close(); return null })
  }, [])

  const connect = useCallback(async (baseUrl: string, token: string) => {
    const base = baseUrl.trim().replace(/\/+$/, '')
    if (base) {
      let u: URL
      try { u = new URL(base) } catch { throw new Error('Enter a valid server URL.') }
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) {
        throw new Error('Use HTTPS, or HTTP only for a local server.')
      }
    }
    const api = new RemoteApi(base, token.trim())
    const session = await api.call<Session>('/api/session')
    if (session.role === 'telematics') throw new Error('This credential is for a telematics feed, not for signing in.')
    const client = new RemoteLiveClient(api)
    setRemote((old) => { old?.client.close(); return { baseUrl: base, session, client } })
  }, [])

  const resetDemo = useCallback(async () => {
    if (!service || workspace !== 'demo') return
    await service.storage.replaceAll(createDemoData())
    window.location.reload()
  }, [service, workspace])

  const live: LiveClient = workspace === 'demo' ? demoLive : remote?.client ?? disconnected
  const subscribe = useCallback((l: () => void) => live.subscribe(l), [live])
  const getSnapshot = useCallback(() => live.getSnapshot(), [live])
  const getConnection = useCallback(() => live.getConnection(), [live])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  const connection = useSyncExternalStore(subscribe, getConnection)

  const value = useMemo<AppContextValue | null>(() => service ? {
    workspace, setWorkspace, data, service, live, snapshot, connection,
    remote: workspace === 'operational' ? remote : null,
    connect, disconnect, now, resetDemo, notify,
  } : null, [service, workspace, setWorkspace, data, live, snapshot, connection, remote, connect, disconnect, now, resetDemo, notify])

  if (error) return <main className="page"><h1>Fleet Manager</h1><p className="notice notice--critical" role="alert">Storage problem: {error}</p></main>
  if (!value) return <main className="page"><p className="muted">Loading Fleet Manager…</p></main>
  return (
    <Ctx.Provider value={value}>
      {children}
      {toast && <div className={`toast toast--${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>{toast.message}</div>}
    </Ctx.Provider>
  )
}
