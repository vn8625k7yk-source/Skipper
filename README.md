# Skipper

The digital wheelhouse: a web app for commercial fishing vessels that runs on the
wheelhouse computer and tablets, records trips and tows from the boat's own GPS,
and keeps working with no signal.

This is **Phase 0 (foundations)** of the build plan: GPS, live chart, trips,
Shoot/Haul with tow tracks, an offline store and the Supabase schema.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # NMEA parser, trip/tow logic, upload queue
npm run build
```

Use **Chrome or Edge** on the wheelhouse computer for the USB GPS.

## GPS

Three sources, one at a time:

| Source | Use | Notes |
| --- | --- | --- |
| Connect USB GPS | USB GPS dongle, or the boat's GPS through a serial-to-USB adapter | Web Serial, Chrome/Edge desktop only. Try 4800 baud first (most marine GPS), then 9600 (most dongles). "Show raw NMEA" shows what is arriving. |
| Use this device | Tablet or laptop location | Fallback when no USB GPS is fitted |
| Simulator | Testing ashore | Sends real NMEA sentences on a 60x clock, so a tow builds in seconds |

Read sentences: RMC (position, speed, course, time), GGA (fix quality, satellites), VTG.
Talker IDs (GP, GN, GL…) are ignored, and bad checksums are dropped.

Many marine GPS outputs are RS-422; use a serial-to-USB adapter that supports
RS-422 as well as RS-232.

## How data is kept

- Everything is written to the browser's database first (IndexedDB via Dexie):
  trips, tows and a position log (every 30 s at sea, every 15 s while towing).
- Each write is also queued in an outbox and uploaded to Supabase when online
  (every minute, or **Sync now**). Trips go before tows before positions.
- A tow's track is built at Haul from every position logged since Shoot, with
  distance and average speed.

## Supabase

1. Create a Supabase project (UK/EU region).
2. Run `supabase/migrations/0001_foundations.sql` (SQL editor or `supabase db push`).
3. Add a vessel row, and a `vessel_members` row linking your user as `owner` or `skipper`.
4. Copy `.env.example` to `.env.local` and fill in the URL, anon key and vessel id.

Row-level security means a user only sees vessels they are a member of; only owners
and skippers can write trips, tows and positions, and a closed trip can only be
changed by an owner. Tow tracks are stored as PostGIS lines for map and area queries.

## Crew logins and safety sign-off

No texts and no cost: the skipper shares one **join link** in the crew WhatsApp
group (`new_join_link()` makes a fresh one and stops the old one). Each crew member
opens it on their own phone, which signs in anonymously and is remembered, types
their name (`join_vessel()`), and is added as deck crew **pending approval**. The
skipper confirms who they are and sets their role (`approve_member()`).

| Role | Sees |
| --- | --- |
| Skipper / owner | Everything |
| Engineer | Safety documents and planned maintenance |
| Deck crew | Safety documents only |

Crew complete the **vessel induction** (a walk-round checklist,
recording who showed them round), then read and tick each **risk assessment and
SOP** (shooting, hauling, coming fast, processing the catch, mending the net,
access and egress), signing each by **typing their name**, which must match the name
they joined with. Each signature stores the person, typed name, time, document,
revision and the exact words ticked, and can never be edited or deleted. Issuing a new revision
(`issue_safety_revision`) asks everyone to sign again; `safety_outstanding` shows
who still has to.

The rules live in `supabase/migrations/0002_crew_safety_signoff.sql` and
`src/safety/safety.ts`.

## Database checks

```bash
supabase/tests/run.sh   # throwaway local Postgres + PostGIS; runs every migration and supabase/tests/*.test.sql
```

## Not built yet

- Join, induction and sign-off screens (database and rules are ready; screens follow once the Supabase project is set up, with anonymous sign-in turned on)
- Offline map tiles (the chart needs signal for the coastline; tracks and tows draw without it)
- Catch entry, costs, settlement, compliance, weather/tide/AIS (Phases 1–3)

## Chart

- **Built-in coastline** (`public/coastline/uk-land.geojson`, Natural Earth 1:10m, public domain) always draws, even with no signal.
- **OpenStreetMap** detail from OpenFreeMap (no API key) draws over it when online: harbours, piers, rivers, place names.
- **OpenSeaMap** buoys, lights and beacons from zoom 9.
- **Save chart for offline**: before sailing, press it with the fishing area on screen. The tiles are kept in the browser, and the service worker (`public/sw.js`, production builds only) serves them at sea. Tiles seen while online are kept too.
- Not for navigation. The approved chart plotter stays the primary means of navigation.

## Tide and weather conditions

Each trip start, shoot and haul saves a conditions record (`src/conditions`):

- **Now, worked out offline from the date:** moon phase, springs/neaps state (springs, taking off, neaps, making), days since and until springs and neaps, and a spring ratio (1 = top of springs, 0 = bottom of neaps). Springs are taken as 1.5 days after new or full moon (`SPRINGS_LAG_DAYS`).
- **Next, when online:** tide times, heights and flood/ebb from the UK Hydrographic Office Admiralty Tidal API, and wind, sea state and swell from Open-Meteo (Met Office models for UK waters). The fields are already in the record (null until then).

In Supabase the tow's `tide_cycle`, `days_since_springs`, `days_since_neaps` and `spring_ratio` are columns, so catch can be compared by springs and neaps.

## Crew details, certificates and approved for sea

Migration 0004 and `src/crew`:

- **Crew details** (`crew_profiles`): address, date of birth and next of kin, with the consent words they agreed to. **Medication** is health data and sits in `crew_medical`. Only the person and the vessel's skippers and owners can read either.
- **GDPR**: crew can erase their own details at any time (`erase_my_personal_data`). Removing someone (`remove_member`) ends their access at once, and `purge_former_crew_personal_data` deletes their details 12 months later (runs nightly with pg_cron). Signatures and certificates are kept as the safety record.
- **Certificates** (`crew_certificates`, photos in the private `crew-certs` bucket): type, course date, expiry. Skippers and owners add and remove them; crew can add their own. Each vessel sets its required list (`vessel_required_certs`; default Sea Survival, Fire Fighting, First Aid, Safety Awareness, Medical ENG1).
- **Approved for sea** (`sea_readiness`, `crew_sea_readiness`): details given, required certificates in date, induction done, every RA/SOP signed, and the skipper has confirmed them. Only approved crew can be ticked aboard a trip (`trip_crew`).

## Guard jobs

A trip is `fishing` or `guard`. A guard job has a client, site, contract/PO number and day rate. The skipper signs a **daily progress report** each day (`daily_progress_reports`), with position, weather, tide and springs/neaps filled in by the app. Clients sometimes have their own DPR form; support for client templates comes later.

## Engineer's checks

Daily checks (each day at sea), trip checks (before each trip) and landing-day maintenance (after each landing). Each item is ticked OK or Problem with a note (`maintenance_check_records`); problems go to the skipper's alerts. Check records can't be edited or deleted.

## Steaming or fishing

From Start trip the boat is logged as steaming. Shoot switches it to fishing. Between tows, if the GPS speed stays over 4 knots for 10 minutes, the app logs steaming again, back-dated to when the run began (a dip under a minute doesn't restart the clock). The next Shoot makes it fishing. Speed, minutes and the fuel rates for each mode are vessel settings (`vessels.steam_speed_kn`, `steam_minutes`, `steam_burn_lph`, `fishing_burn_lph`). The log is in `trip_activity`, and `trip_mode_totals` gives hours and estimated litres per trip. Code: `src/trips/activity.ts`.

## Ports

Departure and landing lists end with "Add new port". An added port is saved for the vessel (`vessel_ports`) and stays on the list. Code: `src/trips/ports.ts`.

## Vessel certificates

Skippers and owners photo a new vessel certificate (survey, liferaft, HRU, EPIRB, medicine chest and so on). The app reads the type and dates, they check them, and `add_vessel_certificate()` saves it, replacing the old one of the same type unless told not to. They can delete old ones. `vessel_certs_due` lists what is expired or due within 45 days for the alerts. Photos go in the private `vessel-certs` bucket. Code: `src/vessel/certs.ts`. The vessel page for this is still to build in the app; it works in the prototype.

## Client DPR forms

`dpr_forms` keeps a client's own daily report form (for example "Brown & May DPR") with its mailing list. Daily reports keep the answers, which form, and when and to whom they were sent. Sending from the app needs an email service (for example Resend) and a sending domain, still to set up.

## Fast button and obstructions

While a tow is in the water, **Fast** drops an obstruction where the boat is and opens it for editing. The skipper can set the name, what it is, depth, damage and notes, and tap the chart to move it. "We're free" records how long the gear was fast. Obstructions stay on the chart, and a warning shows within 1 nm. Data is in `obstructions`, with `obstructions_near()` for the same check on the server. Code: `src/trips/obstructions.ts`, `TripService.fast/freed/updateObstruction`.

## Settings (species, grades, markets, costs)

Skippers set their species (box or basket, kg per unit, in use) and give each its own grades with a £/kg. Cod starts as Sprag, Med, Big, Small, Baby, Robbie, and Haddock as Pinger, Good Seed, Seed, Chipper, Metro, Round. Markets are a % of the usual price, and there are also cost categories. Saved per vessel in `vessel_catalog`. Code: `src/settings`.

## Chart layers

Under the chart: tows on/off, year, trip and fasteners on/off. AIS is to come. A tow in the water always shows. Starting a trip shows just that trip. Code: `src/map/layers.ts`.

## DPR PDFs

Each daily report is made into a PDF, kept at `daily_progress_reports.pdf_path` in the private `dpr-pdfs` bucket, and attached when it is emailed. Sending from Skipper still needs an email service.
