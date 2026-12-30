# Fleet Manager

Mobile and desktop Progressive Web App for managing a liquor delivery operation of about **15 trucks**, plus trailers and a pool of drivers, based at Eagle Farm. It is a separate app from Dock Runner V2.

This repository is **private and unpublished**. The Cloudflare server code is included for local development only.

## Run the demo locally

Requires Node.js 22.12 or later.

```bash
npm ci
npm run dev
```

Open <http://localhost:5173/fleet-manager/>.

To run the production build locally:

```bash
npm run build
npm run preview
```

Open <http://localhost:4173/fleet-manager/>.

The app starts in the **demo workspace**, marked with a yellow banner. All demo vehicles, drivers, transactions and positions are fictional. The simulator moves 15 trucks and advances delivery jobs in the browser; no backend is needed. Use **Settings → Reset demo data** to restore the original demo. **Settings → Use operational workspace** opens a separate, empty workspace for real records.

Manually changing a demo job stops automatic job updates for that truck. Use **Resume automatic updates** on the dispatch board to hand it back to the simulator.

## Features

| Page | What it does |
| --- | --- |
| Dashboard | Due and overdue dates, off-road vehicles, defects, fatigue and equipment alerts |
| Live map | Truck position, speed, heading and last-seen time; stale after 2 minutes, offline after 10 |
| Dispatch | Delivery jobs: assigned → en route → arrived → in progress → complete, with partial, failed and cancelled outcomes; every change stores time and location |
| Vehicles | Create and edit trucks and trailers, with registration, inspection and insurance dates |
| Drivers | Licences and expiry dates, work and rest logs, and advisory checks against NHVR standard hours |
| Checks | Pre-start checks; failed items raise defects, which move through repair and sign-off |
| Maintenance | Service history and schedules by date and kilometres, plus tyres |
| Fuel & costs | Fuel log, full-to-full L/100 km, costs per vehicle and CSV export |
| Pallets | Separate CHEP, Loscam and plain pallet accounts, dockets, pending transfers and statement comparison |
| Runs | Daily driver, truck, trailer and pallet-jack assignments, with conflict checks |
| Pallet jacks | Equipment, faults and charging status |
| Incidents | Incidents, damage and corrective actions |
| Driver reporting | Driver page for phone location and job updates during a shift |
| Settings | Separate workspaces, backup and restore, server connection and install |

Fatigue figures are a high-level advisory aid. They do not replace the official written or approved electronic work diary. See [SCOPING.md](SCOPING.md) for research, sources and the driver privacy requirements.

## Architecture

```
src/
  domain/       Types and pure logic shared with the Worker
  services/     Fleet workflows, IndexedDB adapter, demo data, simulator and live clients
  app/          App shell, routes and shared context
  ui/           Shared components and record forms
  features/     Screens
worker/
  index.ts          Cloudflare Worker API and per-depot Durable Object with WebSockets
  auth.ts           Manager, driver and telematics authentication
  telemetry.ts      Telemetry adapter registry
  migrations/       D1 schema
  wrangler.jsonc    Local Worker configuration
```

Stack: Vite, React, strict TypeScript, React Router (hash routing), Leaflet, vite-plugin-pwa, ESLint and Vitest.

The fleet register is saved on the device through the `FleetStorage` interface. IndexedDB writes each change and a sync outbox entry in one transaction. In the operational workspace, Settings can upload local register changes to the server or download the shared register; conflicting changes are rejected rather than silently overwritten. Live positions and jobs travel to the server in real time.

`TelemetryProvider` and the server's `TelemetryAdapter` allow phone GPS, the simulator, or future feeds such as Teletrac Navman or MiX by Powerfleet to be connected. Vendor-specific telematics integrations are not included yet.

### Tracking limitations and privacy

Phone browsers cannot reliably report location in the background, for example when the screen is locked or navigation is open. Reliable continuous tracking needs a native wrapper or truck telematics. Drivers, including agency drivers, must be notified before tracking starts. New South Wales generally requires 14 days' written notice of workplace surveillance, which is relevant to deliveries to Banora Point.

## Run the backend locally

These commands only use local resources.

```bash
# Generate local-only credentials in worker/.dev.vars (ignored by git)
node scripts/create-local-auth.mjs

npm run worker:db:local
npm run worker:dev
```

In the app, open **Settings**, switch to **Use operational workspace**, and connect with the server URL `http://127.0.0.1:8787` and a token from `worker/.dev.vars`. A driver credential is tied to one driver and one truck; the generated local driver credential uses `driver-01` and `truck-01`, which must match records in the operational register.

Run the local integration check while the Worker is running:

```bash
node scripts/test-worker-local.mjs
```

The D1 database id in `worker/wrangler.jsonc` is a placeholder. Do not deploy the Worker, create Cloudflare resources or publish the app without the owner's approval. Before any real deployment, replace the shared static-token setup as appropriate (for example with managed user identities), restrict package access, and complete the driver notification process.

## Checks

```bash
npm test
npm run lint
npm run typecheck
npm run build
npm run worker:check   # Wrangler dry run; does not deploy
```
