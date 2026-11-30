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

## Not in Phase 0 yet

- Sign-in screen (the schema and policies are ready; the UI comes next)
- Offline map tiles (the chart needs signal for the coastline; tracks and tows draw without it)
- Catch entry, costs, settlement, compliance, weather/tide/AIS (Phases 1–3)
