import { useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AppProvider, useApp } from './AppContext'
import { Dashboard } from '../features/Dashboard'
import { DriversPage, VehiclesPage } from '../features/Registers'
import { ChecksPage } from '../features/Checks'
import { MaintenancePage } from '../features/Maintenance'
import { FuelPage } from '../features/Fuel'
import { EquipmentPage, IncidentsPage, PalletsPage, RunsPage } from '../features/Pallets'
import { MapPage } from '../features/FleetMap'
import { DispatchPage } from '../features/Dispatch'
import { DriverPage as DriverReporting } from '../features/DriverReporting'
import { SettingsPage } from '../features/Settings'

const NAV = [
  { to: '/', label: 'Dashboard', icon: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z' },
  { to: '/map', label: 'Live map', icon: 'M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z' },
  { to: '/dispatch', label: 'Dispatch', icon: 'M3 4h5v16H3zM10 4h5v11h-5zM17 4h4v7h-4z' },
  { to: '/vehicles', label: 'Vehicles', icon: 'M2 6h12v10H2zM14 10h4l4 4v2h-8zM5 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0' },
  { to: '/drivers', label: 'Drivers', icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0' },
  { to: '/checks', label: 'Checks', icon: 'M6 3h12v18H6zM9 12l2 2 4-5' },
  { to: '/maintenance', label: 'Maintenance', icon: 'M14 6a4 4 0 0 0-5 5L3 17l4 4 6-6a4 4 0 0 0 5-5l-3 3-3-3z' },
  { to: '/fuel', label: 'Fuel & costs', icon: 'M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M3 21h13M15 8h2l3 3v6a2 2 0 0 1-5 0M7 7h5v4H7z' },
  { to: '/pallets', label: 'Pallets', icon: 'M3 16h18M3 20h18M5 16v4M12 16v4M19 16v4M5 8h6v8H5zM13 8h6v8h-6z' },
  { to: '/runs', label: 'Runs', icon: 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6' },
  { to: '/equipment', label: 'Pallet jacks', icon: 'M5 3v14h14M5 10h5M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4' },
  { to: '/incidents', label: 'Incidents', icon: 'M12 3 2 21h20zM12 9v5M12 17v1' },
  { to: '/report', label: 'Driver reporting', icon: 'M7 2h10v20H7zM11 18h2' },
  { to: '/settings', label: 'Settings', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2' },
]

function Shell() {
  const { workspace } = useApp()
  const location = useLocation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  useEffect(() => { window.scrollTo(0, 0) }, [location.pathname])
  const mobile = ['/', '/map', '/dispatch', '/vehicles', '/drivers']

  return (
    <div className="app">
      <aside className={'sidebar' + (open ? ' sidebar--open' : '')}>
        <Link to="/" className="brand"><span className="brand__mark">FM</span><span>Fleet Manager<small>Eagle Farm depot</small></span></Link>
        <nav aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.to} to={n.to} onClick={() => setOpen(false)} className={'navlink' + (location.pathname === n.to ? ' navlink--on' : '')} aria-current={location.pathname === n.to ? 'page' : undefined}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={n.icon} /></svg>{n.label}
            </Link>
          ))}
        </nav>
      </aside>
      {open && <button className="scrim" aria-label="Close menu" onClick={() => setOpen(false)} />}
      <div className="content">
        {workspace === 'demo' && (
          <div className="demo-banner" role="note">
            <b>DEMO DATA</b><span>Fictional fleet, drivers and transactions. Truck positions are simulated.</span>
            <button type="button" onClick={() => navigate('/settings')}>Workspace settings</button>
          </div>
        )}
        <header className="mobile-head">
          <Link to="/" className="brand"><span className="brand__mark">FM</span><span>Fleet Manager</span></Link>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'Menu'}</button>
        </header>
        <main className="main">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/map" element={<MapPage />} />
            <Route path="/dispatch" element={<DispatchPage />} />
            <Route path="/vehicles" element={<VehiclesPage />} />
            <Route path="/drivers" element={<DriversPage />} />
            <Route path="/checks" element={<ChecksPage />} />
            <Route path="/maintenance" element={<MaintenancePage />} />
            <Route path="/fuel" element={<FuelPage />} />
            <Route path="/pallets" element={<PalletsPage />} />
            <Route path="/runs" element={<RunsPage />} />
            <Route path="/equipment" element={<EquipmentPage />} />
            <Route path="/incidents" element={<IncidentsPage />} />
            <Route path="/report" element={<DriverReporting />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <nav className="tabbar" aria-label="Mobile">
          {NAV.filter((n) => mobile.includes(n.to)).map((n) => (
            <Link key={n.to} to={n.to} className={'tab' + (location.pathname === n.to ? ' tab--on' : '')}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d={n.icon} /></svg><span>{n.label}</span>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  )
}

export function App() { return <AppProvider><Shell /></AppProvider> }
