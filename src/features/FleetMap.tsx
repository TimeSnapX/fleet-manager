import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useApp } from '../app/AppContext'
import { compass, freshness, isTerminal } from '../domain/live'
import type { Freshness, TelemetryPoint } from '../domain/live'
import { ago, formatTime, label } from '../domain/time'
import { Badge, Empty, PageHeader, Panel, Stat } from '../ui/common'
import { useNames } from '../ui/records'
import { DEPOT } from '../services/simulator'

const COLORS: Record<Freshness, string> = { live: '#16865a', stale: '#b77900', offline: '#b33d3d' }

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
}

export function SimulationControls() {
  const { workspace, live } = useApp()
  const [paused, setPaused] = useState(false)
  if (workspace !== 'demo') return null
  const sim = live as import('../services/live').DemoLiveClient
  return (
    <>
      <button type="button" className="btn" onClick={() => { const p = !paused; sim.simulator.setPaused(p); setPaused(p) }}>
        {paused ? 'Resume simulation' : 'Pause simulation'}
      </button>
    </>
  )
}

export function FleetMap({ compact = false }: { compact?: boolean }) {
  const { snapshot, now, data } = useApp()
  const names = useNames()
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const markers = useRef(new Map<string, L.Marker>())
  const [selected, setSelected] = useState<string | null>(null)
  const [tilesFailed, setTilesFailed] = useState(false)

  useEffect(() => {
    if (!container.current) return
    const m = L.map(container.current, { zoomControl: true, scrollWheelZoom: !compact }).setView([-27.45, 152.75], 9)
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    })
    tiles.on('tileerror', () => setTilesFailed(true))
    tiles.addTo(m)
    L.circleMarker([DEPOT.lat, DEPOT.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#2756b8', fillOpacity: 1 })
      .bindTooltip('Eagle Farm depot').addTo(m)
    map.current = m
    const currentMarkers = markers.current
    const observer = new ResizeObserver(() => m.invalidateSize())
    observer.observe(container.current)
    return () => {
      observer.disconnect()
      m.remove()
      map.current = null
      currentMarkers.clear()
    }
  }, [compact])

  const fitted = useRef(false)
  useEffect(() => {
    const m = map.current
    if (!m) return
    const ids = new Set<string>()
    for (const p of snapshot.positions) {
      ids.add(p.vehicleId)
      const st = freshness(p, now)
      const truck = names.truck(p.vehicleId)
      const iconKey = `${truck}|${st}|${Math.round(p.headingDeg ?? 0)}|${selected === p.vehicleId}`
      let marker = markers.current.get(p.vehicleId)
      const makeIcon = () => L.divIcon({
        className: 'truck-marker-wrap',
        html: `<div class="truck-marker ${selected === p.vehicleId ? 'truck-marker--selected' : ''}" style="background:${COLORS[st]}">${escapeHtml(truck)}<span style="transform:rotate(${Math.round(p.headingDeg ?? 0)}deg)">↑</span></div>`,
        iconSize: [54, 28], iconAnchor: [27, 14],
      })
      const tooltip = `<b>${escapeHtml(names.vehicle(p.vehicleId))}</b><br>${escapeHtml(names.driver(p.driverId))}<br>${p.speedKmh === null ? '—' : Math.round(p.speedKmh) + ' km/h'} · ${label(st)}`
      if (!marker) {
        marker = L.marker([p.lat, p.lng], { icon: makeIcon(), title: truck + ' — ' + label(st), alt: truck }).addTo(m)
        marker.bindTooltip(tooltip, { direction: 'top', offset: [0, -12] })
        marker.on('click', () => setSelected(p.vehicleId))
        marker.getElement()?.setAttribute('data-icon', iconKey)
        markers.current.set(p.vehicleId, marker)
      } else {
        marker.setLatLng([p.lat, p.lng])
        if (marker.getElement()?.getAttribute('data-icon') !== iconKey) {
          marker.setIcon(makeIcon())
          marker.getElement()?.setAttribute('data-icon', iconKey)
        }
        marker.setTooltipContent(tooltip)
      }
    }
    for (const [id, marker] of markers.current) {
      if (!ids.has(id)) { marker.remove(); markers.current.delete(id) }
    }
    if (!fitted.current && snapshot.positions.length) {
      fitted.current = true
      const bounds = L.latLngBounds(snapshot.positions.map((p) => [p.lat, p.lng] as [number, number]))
      bounds.extend([DEPOT.lat, DEPOT.lng])
      m.fitBounds(bounds, { padding: [35, 35], maxZoom: 13 })
    }
  }, [snapshot.positions, now, names, selected, data.vehicles, compact])

  useEffect(() => {
    if (!selected || !map.current) return
    const p = snapshot.positions.find((x) => x.vehicleId === selected)
    if (p && !compact) map.current.panTo([p.lat, p.lng], { animate: false })
    // Only centre when selection changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, compact])

  return (
    <div className="map-wrap">
      <div ref={container} className={`map ${compact ? 'map--compact' : ''}`} role="region" aria-label="Live fleet map" />
      <div className="legend">
        {(['live', 'stale', 'offline'] as const).map((s) => <span key={s}><i style={{ background: COLORS[s] }} />{label(s)}</span>)}
        <span><i style={{ background: '#2756b8' }} />Depot</span>
      </div>
      {tilesFailed && <p className="hint map-offline">Some map tiles are unavailable offline. Truck positions are still shown.</p>}
      {!compact && selected && (
        <SelectedTruck position={snapshot.positions.find((p) => p.vehicleId === selected)} onClose={() => setSelected(null)} />
      )}
    </div>
  )
}

function SelectedTruck({ position: p, onClose }: { position: TelemetryPoint | undefined; onClose(): void }) {
  const { now, snapshot } = useApp()
  const names = useNames()
  if (!p) return null
  const job = snapshot.jobs.find((j) => j.vehicleId === p.vehicleId && !isTerminal(j.status))
  return (
    <div className="map-selection">
      <div>
        <b>{names.vehicle(p.vehicleId)}</b> <Badge value={freshness(p, now)} />
        <div className="small">{names.driver(p.driverId)} · {p.speedKmh === null ? '—' : Math.round(p.speedKmh)} km/h · {compass(p.headingDeg)}</div>
        <div className="small muted">{p.lat.toFixed(5)}, {p.lng.toFixed(5)} · last seen {formatTime(p.recordedAt)} · {label(p.source)}</div>
        {job && <div className="small">{job.reference} · {job.customer} · {label(job.status)}</div>}
      </div>
      <button type="button" className="btn btn--small" onClick={onClose}>Close</button>
    </div>
  )
}

export function MapPage() {
  const { snapshot, now, data, connection } = useApp()
  const names = useNames()
  const [filter, setFilter] = useState<'all' | Freshness>('all')
  const rows = useMemo(() => {
    const map = new Map(snapshot.positions.map((p) => [p.vehicleId, p]))
    const ids = new Set([...data.vehicles.filter((v) => v.kind !== 'trailer' && v.status !== 'retired').map((v) => v.id), ...map.keys()])
    return [...ids].map((id) => ({ id, p: map.get(id), state: freshness(map.get(id), now) }))
      .sort((a, b) => names.truck(a.id).localeCompare(names.truck(b.id), 'en', { numeric: true }))
  }, [snapshot.positions, data.vehicles, now, names])
  const count = (s: Freshness) => rows.filter((r) => r.state === s).length

  return (
    <div className="page">
      <PageHeader title="Live fleet map" subtitle="Current reported position of each truck. Stale after 2 minutes; offline after 10 minutes.">
        <Badge value={connection} />
        <SimulationControls />
      </PageHeader>
      <div className="stats stats--4">
        <Stat label="Trucks" value={rows.length} />
        <Stat label="Live" value={count('live')} tone="good" />
        <Stat label="Stale" value={count('stale')} tone={count('stale') ? 'warning' : undefined} />
        <Stat label="Offline" value={count('offline')} tone={count('offline') ? 'critical' : undefined} />
      </div>
      <Panel><FleetMap /></Panel>
      <Panel title="Truck positions" actions={
        <select aria-label="Filter by tracking status" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All trucks</option><option value="live">Live</option><option value="stale">Stale</option><option value="offline">Offline</option>
        </select>
      }>
        {rows.length === 0 && <Empty>No trucks to show. Add vehicles or connect to the fleet server.</Empty>}
        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Truck</th><th>Driver</th><th>Status</th><th>Speed</th><th>Heading</th><th>Last seen</th><th>Position</th></tr></thead>
              <tbody>{rows.filter((r) => filter === 'all' || r.state === filter).map(({ id, p, state }) => (
                <tr key={id}>
                  <td data-label="Truck"><b>{names.vehicle(id)}</b></td>
                  <td data-label="Driver">{names.driver(p?.driverId ?? null)}</td>
                  <td data-label="Status"><Badge value={state} /></td>
                  <td data-label="Speed">{p?.speedKmh == null ? '—' : `${Math.round(p.speedKmh)} km/h`}</td>
                  <td data-label="Heading">{compass(p?.headingDeg ?? null)}</td>
                  <td data-label="Last seen">{p ? ago(p.recordedAt, now) : 'Never'}</td>
                  <td data-label="Position" className="mono">{p ? `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` : '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  )
}
