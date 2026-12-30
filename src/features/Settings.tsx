import { useState, useEffect } from 'react'
import { errorMessage, useApp } from '../app/AppContext'
import { Badge, PageHeader, Panel, download } from '../ui/common'
import { today } from '../domain/time'
import { RegistrySync } from '../services/registrySync'
import { reporter } from '../services/reporter'

export function SettingsPage() {
  const { workspace, setWorkspace, service, connect, disconnect, remote, connection, resetDemo, notify } = useApp()
  const [url, setUrl] = useState(() => {
    try { return localStorage.getItem('fleet-manager-server') ?? '' } catch { return '' }
  })
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState(0)
  const [install, setInstall] = useState<Event | null>(null)

  useEffect(() => {
    let active = true
    const refresh = () => { void service.storage.pendingChanges().then((c) => { if (active) setPending(c.length) }) }
    refresh()
    const unsub = service.storage.subscribe(refresh)
    const before = (e: Event) => { e.preventDefault(); setInstall(e) }
    window.addEventListener('beforeinstallprompt', before)
    return () => { active = false; unsub(); window.removeEventListener('beforeinstallprompt', before) }
  }, [service])

  async function run(fn: () => Promise<void>) {
    setBusy(true)
    try { await fn() } catch (e) { notify(errorMessage(e), 'error') }
    finally { setBusy(false) }
  }

  async function switchTo(w: typeof workspace) {
    await reporter.stop()
    setWorkspace(w)
  }

  return (
    <div className="page page--narrow">
      <PageHeader title="Settings" />
      <Panel title="Workspace">
        <div className="stack">
          <p>Current workspace: <Badge value={workspace} text={workspace === 'demo' ? 'Demo' : 'Operational'} /></p>
          <p className="muted">The demo and operational workspaces use separate storage on this device. Demo data is never uploaded to the fleet server.</p>
          <div className="actions">
            <button type="button" className="btn" disabled={workspace === 'demo'} onClick={() => void switchTo('demo')}>Use demo workspace</button>
            <button type="button" className="btn" disabled={workspace === 'operational'} onClick={() => void switchTo('operational')}>Use operational workspace</button>
            {workspace === 'demo' && <button type="button" className="btn btn--danger" onClick={() => {
              if (window.confirm('Reset all demo data to the original demo fleet?')) void run(resetDemo)
            }}>Reset demo data</button>}
          </div>
        </div>
      </Panel>

      <Panel title="Shared fleet server">
        <div className="stack">
          <div className="toolbar"><Badge value={connection} />{remote && <span>{remote.session.name} · {remote.session.role} · {remote.session.depot}</span>}</div>
          {workspace === 'demo' ? <p className="muted">Switch to the operational workspace to connect managers and drivers to a shared server.</p> : remote ? (
            <>
              {remote.session.role === 'manager' && (
                <>
                  <p className="muted">Live tracking and delivery jobs are shared in real time. Upload or download the fleet register to share vehicles, drivers and other records. Drivers receive the records relevant to them when they download.</p>
                </>
              )}
              {remote.session.role === 'driver' && <p className="muted">Download to get your driver details, truck and runs.</p>}
              <div className="actions">
                {remote.session.role === 'manager' && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(async () => {
                  const n = await new RegistrySync(service.storage, remote.client.api, remote.session.depot).upload()
                  notify(n + ' register change(s) uploaded.')
                })}>Upload local changes ({pending})</button>}
                <button type="button" className="btn" disabled={busy} onClick={() => {
                  if (window.confirm('Replace this device\'s operational register with the shared server copy? Local changes that have not been uploaded will be lost.')) {
                    void run(async () => {
                      const n = await new RegistrySync(service.storage, remote.client.api, remote.session.depot).download()
                      notify(n + ' record(s) downloaded.')
                    })
                  }
                }}>Download shared register</button>
                <button type="button" className="btn btn--danger" onClick={() => { void reporter.stop(); disconnect() }}>Disconnect</button>
              </div>
            </>
          ) : (
            <form className="form" onSubmit={(e) => {
              e.preventDefault()
              void run(async () => {
                await connect(url, token)
                try { localStorage.setItem('fleet-manager-server', url.trim()) } catch { /* ignore */ }
                setToken('')
                notify('Connected to the fleet server.')
              })
            }}>
              <div className="field"><label htmlFor="server-url">Server URL</label><input id="server-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Leave blank to use the local development proxy" /></div>
              <div className="field"><label htmlFor="server-token">Access token</label><input id="server-token" type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} /></div>
              <p className="hint">The token is kept only for this session and is cleared when the page closes.</p>
              <div><button type="submit" className="btn btn--primary" disabled={busy}>Connect</button></div>
            </form>
          )}
        </div>
      </Panel>

      <Panel title="Backup and restore">
        <div className="stack">
          <p className="muted">Save a copy of the current workspace's fleet register. Live demo positions are not included.</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => void run(async () => {
              download('fleet-manager-' + workspace + '-' + today() + '.json', await service.exportBackup())
            })}>Download backup</button>
            <label className="btn">Restore backup
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                if (!window.confirm('Replace all fleet register data in this workspace with the backup?')) return
                void run(async () => {
                  const text = await file.text()
                  const parsed = JSON.parse(text) as { demo?: boolean }
                  if (Boolean(parsed.demo) !== (workspace === 'demo')) throw new Error('This backup belongs to a different workspace.')
                  await service.restoreBackup(text)
                  notify('Backup restored.')
                })
              }} />
            </label>
          </div>
        </div>
      </Panel>

      <Panel title="Install app">
        {install ? <button type="button" className="btn btn--primary" onClick={() => {
          const e = install as Event & { prompt(): Promise<void> }
          void e.prompt()
          setInstall(null)
        }}>Install app</button> : <p className="muted">Use your browser's Install app or Add to Home screen option when Fleet Manager is served over HTTPS.</p>}
      </Panel>
    </div>
  )
}
