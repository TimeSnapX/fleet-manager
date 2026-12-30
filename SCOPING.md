# Fleet Manager: scoping

Researched 30 December 2026. This is a planning summary for a liquor delivery operation of about **15 trucks**, plus trailers and a pool of drivers, assumed to start from one depot (Eagle Farm). Runs cover South East Queensland, west to Toowoomba and Dalby, and south into NSW as far as Banora Point. A manager and drivers will likely share data.

Fleet Manager is separate from Dock Runner V2, the driver app. Regulatory points below are a high-level summary, not legal advice. Check the linked official sources before relying on them.

## What fleet tools typically cover

| Area | Typical features |
| --- | --- |
| Trucks and trailers | Register of rigid trucks, prime movers and trailers: fleet number, rego, state, VIN, make/model, body type, pallet capacity, GVM/GCM/ATM, axle configuration and dimensions. Track registration, Queensland certificate of inspection, insurance and service dates separately for trucks and trailers. |
| Chain of Responsibility (CoR) and HVNL | Under the Heavy Vehicle National Law, everyone who influences a transport task (operators, schedulers, loaders, consignors and others) must ensure safety so far as is reasonably practicable, in relation to what they can control. Keep records of loading and load restraint, schedules, axle and gross weighbridge readings, defects and maintenance. The amended HVNL commenced on **1 August 2026**. [1][2][3] |
| Mass and dimensions | General mass limits depend on axle type and spacing; a vehicle must also stay within the manufacturer's GVM or GCM, trailer ATM and coupling ratings. Higher Mass Limits apply only on approved networks and conditions. The 2026 changes bring concessional limits into general mass limits. Typical general dimensions are **2.5 m wide** and **4.3 m high**; a typical rigid truck is limited to 12.5 m long. Store docks, awnings and bridges can be lower, so store access is separate from road limits. [3][4][5] |
| Registration and inspections | In Queensland, heavy vehicles generally need a current certificate of inspection as well as registration. COIs are normally valid for 12 months unless cancelled. Store these as separate dates. [6] |
| Drivers | Profile, employment type (including agency drivers), licence class, issuing state, expiry and conditions, availability, and fatigue plan. Queensland classes: **HR**, heavy rigid over 8 t GVM with more than two axles, towing up to 9 t GVM; **HC**, truck over 8 t GVM with a trailer over 9 t GVM, including articulated vehicles; **MC**, B-doubles and road trains. Each higher class covers the lower ones. [7] |
| Fatigue and work diaries | See below. |
| Pre-start checks and defects | Daily walk-around by the driver: brakes, lights, tyres and wheels, fluids, couplings, curtains, straps, tail lift and emergency equipment. Failed items create defects with photos, severity and a repair history. Critical defects take the truck or trailer off the road until a manager records the repair. NHVR defect notices should be recorded too. [8][9] |
| Maintenance and service | Preventive services by date, kilometres or engine hours (whichever comes first), work orders, workshop or mobile mechanic, parts, labour cost and downtime. |
| Tyres | Position, brand, size, serial, fitment date, pressure and tread depth; rotations, punctures and replacements. NHVR daily checks flag tread depth below 1.5 mm. A basic tread check in the pre-start is enough to start with. [8] |
| Fuel | Date, litres, cost, odometer, station and driver; diesel and AdBlue; L/100 km and cost per kilometre; flag unusual consumption. |
| Live tracking and jobs | **MVP.** Live map of all trucks with last position, speed, heading, last-seen time and stale/offline state. Each delivery job moves through assigned, en route, arrived, in progress and complete, or ends as failed, partial or cancelled. Every change records a timestamp and location. See below. |
| Scheduling and run allocation | Daily board assigning driver, truck and trailer to runs. Check licence class and expiry, driver availability, vehicle defects and double-booking. Take store delivery windows into account. Hand off the assigned run to the driver app. |
| Pallet assets | Separate accounts per provider (CHEP, Loscam) and keep plain pallets distinct. CHEP and Loscam pallets are hired pooling equipment. A transfer needs a declared transfer docket; without one, the sender may remain liable for hire. Record delivered, exchanged, transferred and returned quantities, counterparties, docket references and disputes, and reconcile against provider statements. [10][11] |
| Jacks and electric pallet jacks | Manual and electric pallet jacks as assets, assigned to a truck or the depot. Pre-use checks, faults, service dates, battery type and end-of-shift charging confirmation. Flag jacks not confirmed on charge. Keep hazardous or faulty jacks out of use and follow the manufacturer's charging instructions. |
| Incidents and damage | Crashes, near misses, broken liquor, dock or customer damage, injuries. Record time, place, people, vehicle, photos, witnesses, insurance reference and corrective actions. Some workplace incidents must be reported immediately to Workplace Health and Safety Queensland. [12] |

### Fatigue and work diaries

- **Who:** fatigue laws apply to fatigue-regulated heavy vehicles, generally trucks over 12 t GVM. Work includes loading and unloading as well as driving. Since 1 August 2026, drivers must not drive any heavy vehicle over 4.5 t GVM while impaired by fatigue. [13]
- **Standard hours (solo driver):** maximum work with minimum rest, including 5¼ hours work in 5½ hours, 7½ in 8 hours, 10 in 11 hours and **12 hours in 24 hours**, with at least 7 continuous hours of stationary rest in 24 hours. Seven-day and 14-day or 28-day limits also apply. [14]
- **Basic Fatigue Management (BFM):** previously allowed accredited operators more flexible hours, up to 14 hours in 24 for solo drivers under defined conditions. From 1 August 2026, **Alternative Compliance Accreditation – Fatigue (ACA-F)** and Alternative Compliance Hours replace BFM and Advanced Fatigue Management. Existing BFM accreditations remain valid until they expire, are cancelled or the operator transitions. Support all of these in the data model. [13][15]
- **Work diary:** required for work more than 100 km from base, and in all cases under BFM and similar accredited options, including the preceding 28 days. Local work still needs operator records. Written diaries and approved electronic work diaries are the legal records; this app should not claim to replace them. [16]

## Live tracking and job status (MVP)

This is now part of the MVP rather than a later feature.

- **Live fleet map:** one marker per truck, updated in real time. Show speed, heading and last-seen time. Initial thresholds: live under 2 minutes, stale from 2 to 10 minutes, offline at 10 minutes or more, or when the driver ends reporting.
- **Jobs:** assigned → en route → arrived → in progress → complete. A job can also end as failed, partial or cancelled. The server validates each transition and stores the device time, server receipt time and location. If no GPS fix is available, record that the location is missing rather than inventing one.
- **Dispatch board:** columns by job status, with filters by truck or driver and a history for each job.
- **Driver reporter:** a driver page in this PWA sends phone location and job updates. A future Dock Runner V2 integration can use the same API. No change to Dock Runner V2 is part of this scaffold.
- **Background limitation:** phone browsers and installed PWAs cannot reliably send location when the screen is locked, another app (such as navigation) is open, or the system suspends the browser. For dependable tracking across 15 trucks, use a **native wrapper** (for example Capacitor with a background-location plugin) or a **telematics feed** from the trucks. [17]
- **Backend:** Cloudflare Workers for the API, one Durable Object per depot for live state and WebSocket fan-out, and D1 for durable records. The code is local only; nothing is deployed.
- **Providers:** a `TelemetryProvider` interface normalises positions from the phone, the simulator and, later, Teletrac Navman, MiX by Powerfleet or other vendors. Vendor credentials must stay on the server.

### Scale

Assume 15 trucks, 10–20 trailers and a driver pool of roughly 20–30 including casual and agency drivers. Fifteen daily pre-starts are about 4,000–5,500 a year. At one position every 15 seconds for a 10-hour shift, 15 trucks produce about **36,000 positions a day**. Keep only the latest position in the live state, and write a reduced history (for example one point a minute) to D1. Register data of this size can be loaded in full on the device.

## Reference products

- [Teletrac Navman TN360](https://teletracnavman.com.au/fleet-management-software): connected fleet management, with [compliance and pre-start inspections](https://teletracnavman.com.au/fleet-management-software/compliance) and [vehicle maintenance](https://teletracnavman.com.au/product-resources/tn360-vehicle-maintenance). Closest Australian telematics reference.
- [MiX by Powerfleet](https://mixtelematics.com/au): fleet telematics, driver tracking and an API for GPS data.
- [Fleetio](https://fleetio.com/features/vehicle-inspections): digital inspections that create issues from failed checks, plus [preventive maintenance and costs](https://fleetio.com/solutions/fleet-cost-reduction-software).
- [Trimble tyre tracking](https://transportation.trimble.com/en/solutions/add-on/tire-tracking): dedicated tyre monitoring.
- [Linfox smart transport](https://linfox.com/capabilities/smarter-supply-chains), [Linfox Digital Freight Network](https://linfox.com/transforming-with-technology-linfox-digital-freight-network) and [Linfox IT systems](http://linfox.com/services-and-sectors/tier-one-it-systems.htm): enterprise examples covering scheduling, tracking, load building, paperless delivery and SAP transport management. This public material does not show which systems BevChain uses at Eagle Farm.
- Pallet providers: [CHEP](https://chep.com/files/download/CHEP%20Australia_Introduction%20to%20Equipment%20Control%20Cards.pdf) and [Loscam](http://loscam.com/en/services/pallet-pooling).

## MVP recommendation

### Must-haves

1. Live fleet map for all 15 trucks, and a reliable reporting method for each truck.
2. Delivery jobs with the full status pipeline, timestamped and located history, and a dispatch board.
3. Shared backend with separate manager and driver access, plus driver privacy notices.
4. Truck and trailer register with rego, inspection and service warnings.
5. Driver pool with licence classes and expiry warnings.
6. Simple daily allocation of driver, truck and trailer to a run, warning about licence mismatches, unavailable drivers and unusable vehicles.
7. Mobile pre-start checks that raise defects, including taking an unsafe vehicle off the road.
8. Maintenance and service log.
9. CHEP and Loscam movements with docket references and balances.
10. Basic electric pallet jack register with end-of-shift charging confirmation.
11. Backup and export.

Version 1 implements all of the above. The demo runs entirely in the browser with fictional data. In the operational workspace, live tracking and jobs use the Cloudflare backend, and register data can be uploaded to or downloaded from it. The backend has only been run locally and is not deployed.

### Later

- Full sync of vehicle, driver, maintenance and pallet registers (the local storage layer already records changes for this).
- Direct integration with Teletrac Navman, MiX or another telematics provider.
- Detailed tyre register, fuel analysis and cost reports.
- Automatic route optimisation, geofenced arrival detection and customer ETAs.
- Fatigue planning aids that remain advisory.
- Incident and damage workflow (use a simple defect or note in the meantime, or move this into the MVP if needed).
- Multiple depots, and file or API exchange with Dock Runner V2.

### Leave out

- Payroll, timesheets, invoicing and accounting.
- Liquor stock, ordering and customer sales.
- Serving as a legal electronic work diary unless an approved system is used.
- Covert or off-duty tracking, driver scoring and in-cab cameras.
- Automatic certification that a vehicle is legally compliant for mass, dimensions or fatigue.
- Confidential BevChain, Linfox or customer data in the repository.

## Driver privacy

Drivers, including agency and casual drivers, must be told **before tracking starts** what is collected, why, when, who can see it and how long it is kept. Because drivers may work through Randstad, notify both the operator's own drivers and agency drivers.

New South Wales has specific rules under the **Workplace Surveillance Act 2005 (NSW)**, which covers tracking surveillance and applies while employees are at work. An employer generally must give at least **14 days' written notice** before starting surveillance, describing the kind, how and when it will be carried out, and whether it is continuous or intermittent. This matters for deliveries to Banora Point. Confirm with a lawyer how the Act applies to a Queensland-based operation sending drivers into NSW. [18][19]

Recommended practice: track only during shifts and show a clear indicator; avoid tracking breaks and private travel; restrict access to managers; retain detailed history for a limited period; do not use location data for unrelated performance monitoring; and give drivers a way to raise concerns. An in-app acknowledgement does not replace the employer's written notice.

## Open questions

- Is Fleet Manager for Jarrad's own use, a small operator, or a pitch to BevChain?
- Will it stay at one depot or need multiple depots?
- What mix of rigid trucks, trailers and combinations is used, and how many drivers are in the pool?
- Will trucks report through phones, existing telematics or a mix?
- Who owns the app and approves storing operational data, given the agency arrangement?

## Sources

1. NHVR, [Primary duty scope](https://nhvr.gov.au/safety-accreditation-compliance/chain-of-responsibility/the-primary-duty/primary-duty-scope).
2. NHVR, [Load Restraint Guide](https://nhvr.gov.au/road-access/loading/load-restraint-guide).
3. NHVR, [Changes to heavy vehicle mass and size rules](https://wws.nhvr.gov.au/document/862).
4. NHVR, [General Mass Limits](https://wws.nhvr.gov.au/road-access/mass-and-dimension/mass-limits/general-mass-limits).
5. NHVR, [National heavy vehicle mass and dimension limits](https://vehiclecompliance.net/pdfs/201607-0116-mass-and-dimension-limits.pdf) (2016 copy; check current limits) and [NHVIM Section 16, vehicle dimensions](https://wws.nhvr.gov.au/document/645).
6. Queensland Government, [About certificates of inspection](https://www.qld.gov.au/transport/buying/vehicleinspection/periodicinspection/about) and [certificate of inspection requirements](https://www.qld.gov.au/transport/buying/vehicleinspection/periodicinspection/vehicletypes).
7. Queensland Government, [Licence types, classes and conditions](https://www.qld.gov.au/transport/licensing/driver-licensing/types).
8. NHVR, [Creating heavy vehicle daily checks](https://wws.nhvr.gov.au/document/474).
9. NHVR, [Heavy vehicle defects](https://nhvr.gov.au/safety-accreditation-compliance/on-road-compliance-and-enforcement/heavy-vehicle-defects).
10. CHEP Australia, [Introduction to Equipment Control Cards](https://chep.com/files/download/CHEP%20Australia_Introduction%20to%20Equipment%20Control%20Cards.pdf).
11. Loscam, [Pallet pooling](http://loscam.com/en/services/pallet-pooling) and [equipment control policy](https://loscam.com/storage/uploads/4dfd338e-b335-4591-b1e9-5f1159680b43/Primary-Connect-Equipment-Control-Policy.pdf).
12. WorkSafe Queensland, [Confirm if an incident is notifiable](https://worksafe.qld.gov.au/safety-and-prevention/incidents-and-notifications/notify-us-of-an-incident/notify-workplace-health-and-safety-queensland-or-electrical-safety-office/confirm-if-an-incident-is-notifiable).
13. NHVR, [Work and rest hours](https://wws.nhvr.gov.au/safety-accreditation-compliance/fatigue-management/work-and-rest-requirements).
14. NHVR, [Work and rest requirements](https://wws.nhvr.gov.au/node/283/printable/pdf).
15. NHVR, [Alternative Compliance Accreditation – Fatigue](https://wws.nhvr.gov.au/safety-accreditation-compliance/fatigue-management/alternative-compliance-accreditation-aca-fatigue) and [ACA-F templated tables](https://wws.nhvr.gov.au/document/878). BFM comparison: [ManageVehicle](https://managevehicle.com/bfm-accreditation).
16. NHVR, [Record keeping requirements](https://nhvr.gov.au/safety-accreditation-compliance/fatigue-management/record-keeping-requirements).
17. MDN, [Page Visibility API](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API).
18. NSW legislation, [Workplace Surveillance Act 2005](https://legislation.nsw.gov.au/view/whole/html/inforce/current/act-2005-047).
19. Baker Love Lawyers, [Surveillance of employees in the workplace](https://bakerlove.com.au/surveillance-of-employees-in-the-workplace).
