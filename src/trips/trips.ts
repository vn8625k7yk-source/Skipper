import type { Fix } from '../gps/nmea'
import { trackLengthNm, type LatLon } from '../gps/geo'
import { type SkipperDB, type Trip, type Tow, uuid } from '../db/local'
import { conditionsAt } from '../conditions/conditions'

/** How often a position is logged: every 30 s at sea, every 15 s while a tow is in the water. */
export const LOG_INTERVAL_MS = { atSea: 30_000, towing: 15_000 }

export class TripService {
  private lastLogged = 0
  constructor(private db: SkipperDB, private vesselId: string) {}

  activeTrip() {
    return this.db.trips.where('vessel_id').equals(this.vesselId).filter(t => t.ended_at === null).first()
  }
  async activeTow(tripId: string) {
    return (await this.db.tows.where('trip_id').equals(tripId).toArray()).find(t => t.haul_at === null)
  }
  towsFor(tripId: string) {
    return this.db.tows.where('trip_id').equals(tripId).sortBy('number')
  }

  async startTrip(opts: { skipperId?: string | null; departurePort?: string; targetSpecies?: string; fuelOnboard?: number; at?: number }) {
    if (await this.activeTrip()) throw new Error('A trip is already running. End it before starting another.')
    const at = opts.at ?? Date.now()
    const year = new Date(at).getFullYear()
    const thisYear = await this.db.trips.where('vessel_id').equals(this.vesselId)
      .filter(t => new Date(t.started_at).getFullYear() === year).count()
    const trip: Trip = {
      id: uuid(), vessel_id: this.vesselId, number: thisYear + 1, skipper_id: opts.skipperId ?? null,
      started_at: at, ended_at: null, departure_port: opts.departurePort ?? null, landing_port: null,
      target_species: opts.targetSpecies ?? null, fuel_onboard_start: opts.fuelOnboard ?? null,
      start_conditions: conditionsAt(at),
    }
    await this.db.transaction('rw', this.db.trips, this.db.outbox, async () => {
      await this.db.trips.add(trip)
      await this.queue('trips', trip)
    })
    return trip
  }

  async shoot(fix: Fix) {
    const trip = await this.activeTrip()
    if (!trip) throw new Error('Start a trip before shooting.')
    if (await this.activeTow(trip.id)) throw new Error('A tow is already in the water. Haul it first.')
    const n = (await this.db.tows.where('trip_id').equals(trip.id).count()) + 1
    const pos: LatLon = [fix.lat, fix.lon]
    const tow: Tow = {
      id: uuid(), trip_id: trip.id, number: n, shoot_at: fix.at, haul_at: null,
      shoot_position: pos, haul_position: null, track: [pos], speed_kn: fix.sog, heading: fix.cog, distance_nm: null,
      shoot_conditions: conditionsAt(fix.at), haul_conditions: null,
    }
    await this.db.transaction('rw', this.db.tows, this.db.outbox, async () => {
      await this.db.tows.add(tow)
      await this.queue('tows', tow)
    })
    await this.logPosition(fix, true)
    return tow
  }

  /** Closes the tow and builds its track from every position logged while it was in the water. */
  async haul(fix: Fix) {
    const trip = await this.activeTrip()
    const tow = trip && await this.activeTow(trip.id)
    if (!tow) throw new Error('No tow in the water.')
    await this.logPosition(fix, true)
    const logged = await this.db.positions.where('[vessel_id+at]')
      .between([this.vesselId, tow.shoot_at], [this.vesselId, fix.at], true, true).toArray()
    const track: LatLon[] = [tow.shoot_position, ...logged.map(p => [p.lat, p.lon] as LatLon)]
    const distance = trackLengthNm(track)
    const hrs = (fix.at - tow.shoot_at) / 3600e3
    const done: Tow = {
      ...tow, haul_at: fix.at, haul_position: [fix.lat, fix.lon], track,
      distance_nm: +distance.toFixed(2), speed_kn: hrs > 0 ? +(distance / hrs).toFixed(2) : tow.speed_kn,
      haul_conditions: conditionsAt(fix.at),
    }
    await this.db.transaction('rw', this.db.tows, this.db.outbox, async () => {
      await this.db.tows.put(done)
      await this.queue('tows', done)
    })
    return done
  }

  async endTrip(landingPort?: string, at = Date.now()) {
    const trip = await this.activeTrip()
    if (!trip) throw new Error('No active trip.')
    if (await this.activeTow(trip.id)) throw new Error('Haul the tow before ending the trip.')
    const done = { ...trip, ended_at: at, landing_port: landingPort ?? null }
    await this.db.transaction('rw', this.db.trips, this.db.outbox, async () => {
      await this.db.trips.put(done)
      await this.queue('trips', done)
    })
    return done
  }

  /** Call on every GPS fix; logs only at the set interval, and only while at sea. */
  async onFix(fix: Fix) {
    const trip = await this.activeTrip()
    if (!trip) return false
    const towing = !!(await this.activeTow(trip.id))
    const every = towing ? LOG_INTERVAL_MS.towing : LOG_INTERVAL_MS.atSea
    if (fix.at - this.lastLogged < every) return false
    await this.logPosition(fix)
    return true
  }

  private async logPosition(fix: Fix, force = false) {
    if (!force && fix.at <= this.lastLogged) return
    this.lastLogged = fix.at
    const row = { vessel_id: this.vesselId, at: fix.at, lat: fix.lat, lon: fix.lon, sog: fix.sog, cog: fix.cog }
    await this.db.transaction('rw', this.db.positions, this.db.outbox, async () => {
      await this.db.positions.add(row)
      await this.queue('positions', row)
    })
  }

  private queue(table: 'trips' | 'tows' | 'positions', row: object) {
    return this.db.outbox.add({ table, op: 'upsert', row: { ...row }, queued_at: Date.now(), attempts: 0 })
  }
}
