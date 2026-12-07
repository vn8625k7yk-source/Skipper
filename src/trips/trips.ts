import type { Fix } from '../gps/nmea'
import { trackLengthNm, type LatLon } from '../gps/geo'
import { type SkipperDB, type SyncTable, type Trip, type Tow, uuid } from '../db/local'
import { DEFAULT_MODE_SETTINGS, SteamWatch, currentSegment, type ActivitySegment, type Mode, type ModeSettings } from './activity'
import { findPort, portList, tidyPortName } from './ports'
import { checkObstruction, nearObstructions, type Obstruction } from './obstructions'
import { DEFAULT_CATALOG, checkCatalog, type Catalog } from '../settings/catalog'
import { conditionsAt } from '../conditions/conditions'

/** How often a position is logged: every 30 s at sea, every 15 s while a tow is in the water. */
export const LOG_INTERVAL_MS = { atSea: 30_000, towing: 15_000 }

export class TripService {
  private lastLogged = 0
  private steam: SteamWatch
  constructor(private db: SkipperDB, private vesselId: string, modeSettings: ModeSettings = DEFAULT_MODE_SETTINGS) {
    this.steam = new SteamWatch(modeSettings)
  }

  setModeSettings(s: ModeSettings) { this.steam.setSettings(s) }

  activityFor(tripId: string) {
    return this.db.activity.where('trip_id').equals(tripId).sortBy('started_at')
  }

  /** Closes the open segment and opens one in the new mode (nothing happens if already in that mode). */
  private async setMode(tripId: string, mode: Mode, at: number, auto: boolean) {
    const open = currentSegment(await this.activityFor(tripId))
    if (open?.mode === mode) return
    await this.db.transaction('rw', this.db.activity, this.db.outbox, async () => {
      if (open) {
        const closed = { ...open, ended_at: Math.max(open.started_at, at) }
        await this.db.activity.put(closed)
        await this.queue('trip_activity', closed)
      }
      const seg: ActivitySegment = { id: uuid(), trip_id: tripId, mode, started_at: at, ended_at: null, auto }
      await this.db.activity.add(seg)
      await this.queue('trip_activity', seg)
    })
  }

  obstructions() {
    return this.db.obstructions.where('vessel_id').equals(this.vesselId).toArray()
  }

  /** Obstructions within a mile of here, nearest first, for the warning when shooting or towing. */
  async obstructionsNear(fix: Fix, ignore: string[] = []) {
    return nearObstructions([fix.lat, fix.lon], await this.obstructions(), undefined, ignore)
  }

  /** The Fast button: marks where the gear came fast on the tow in the water. The skipper edits it after. */
  async fast(fix: Fix, by: string | null = null) {
    const trip = await this.activeTrip()
    const tow = trip && await this.activeTow(trip.id)
    if (!trip || !tow) throw new Error('Fast is for a tow in the water.')
    const o: Obstruction = {
      id: uuid(), vessel_id: this.vesselId, lat: fix.lat, lon: fix.lon, kind: 'Came fast',
      name: `Fast · trip ${trip.number} tow ${tow.number}`, depth: null, damage: null, notes: null,
      trip_id: trip.id, tow_id: tow.id, marked_at: fix.at, freed_at: null, marked_by: by,
    }
    await this.putObstruction(o)
    await this.logPosition(fix, true)
    return o
  }

  /** "We're free": records how long the gear was fast. */
  async freed(id: string, at = Date.now()) {
    const o = await this.db.obstructions.get(id)
    if (!o) throw new Error('That obstruction is not on the chart.')
    return this.putObstruction({ ...o, freed_at: Math.max(o.marked_at, at) })
  }

  /** Marks an obstruction anywhere (e.g. one heard about on the radio). */
  markObstruction(pos: { lat: number; lon: number }, by: string | null = null, at = Date.now()) {
    return this.putObstruction({ id: uuid(), vessel_id: this.vesselId, lat: pos.lat, lon: pos.lon, kind: 'Other', name: 'Obstruction',
      depth: null, damage: null, notes: null, trip_id: null, tow_id: null, marked_at: at, freed_at: null, marked_by: by })
  }

  /** Saves the skipper's edits: name, what it is, depth, damage, notes, or a moved position. */
  async updateObstruction(o: Obstruction) {
    const err = checkObstruction(o)
    if (err) throw new Error(err)
    return this.putObstruction({ ...o, name: o.name.trim() })
  }

  async deleteObstruction(id: string) {
    await this.db.transaction('rw', this.db.obstructions, this.db.outbox, async () => {
      await this.db.obstructions.delete(id)
      await this.db.outbox.add({ table: 'obstructions', op: 'delete', row: { id }, queued_at: Date.now(), attempts: 0 })
    })
  }

  private async putObstruction(o: Obstruction) {
    await this.db.transaction('rw', this.db.obstructions, this.db.outbox, async () => {
      await this.db.obstructions.put(o)
      await this.queue('obstructions', o)
    })
    return o
  }

  /** The skipper's species, grades, markets and cost categories (the starting set until changed). */
  async catalog(): Promise<Catalog> {
    return (await this.db.catalog.get(this.vesselId))?.catalog ?? structuredClone(DEFAULT_CATALOG)
  }

  async saveCatalog(c: Catalog) {
    const err = checkCatalog(c)
    if (err) throw new Error(err)
    const row = { vessel_id: this.vesselId, catalog: c, updated_at: Date.now() }
    await this.db.transaction('rw', this.db.catalog, this.db.outbox, async () => {
      await this.db.catalog.put(row)
      await this.queue('vessel_catalog', row)
    })
    return c
  }

  /** Ports for the departure and landing lists: built-in ones plus any this vessel added. */
  async ports() {
    const added = await this.db.ports.where('vessel_id').equals(this.vesselId).sortBy('added_at')
    return portList(added.map(p => p.name))
  }

  /** Adds a port to the vessel's list and returns its name as listed (an existing one if already there). */
  async addPort(raw: string) {
    const name = tidyPortName(raw)
    if (!name) throw new Error('Type the port name first.')
    const have = findPort(await this.ports(), name)
    if (have) return have
    const row = { id: uuid(), vessel_id: this.vesselId, name, added_at: Date.now() }
    await this.db.transaction('rw', this.db.ports, this.db.outbox, async () => {
      await this.db.ports.add(row)
      await this.queue('vessel_ports', row)
    })
    return name
  }

  activeTrip() {
    return this.db.trips.where('vessel_id').equals(this.vesselId).filter(t => t.ended_at === null).first()
  }
  async activeTow(tripId: string) {
    return (await this.db.tows.where('trip_id').equals(tripId).toArray()).find(t => t.haul_at === null)
  }
  /** Every trip and tow for this vessel, for the chart's year and trip pickers. */
  async history() {
    const trips = await this.db.trips.where('vessel_id').equals(this.vesselId).toArray()
    const ids = trips.map(t => t.id)
    const tows = ids.length ? await this.db.tows.where('trip_id').anyOf(ids).toArray() : []
    return { trips, tows }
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
    this.steam.reset()
    await this.setMode(trip.id, 'steaming', at, false)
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
    await this.setMode(trip.id, 'fishing', fix.at, false)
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
    await this.db.transaction('rw', this.db.trips, this.db.activity, this.db.outbox, async () => {
      await this.db.trips.put(done)
      await this.queue('trips', done)
      const open = currentSegment(await this.db.activity.where('trip_id').equals(trip.id).toArray())
      if (open) {
        const closed = { ...open, ended_at: Math.max(open.started_at, at) }
        await this.db.activity.put(closed)
        await this.queue('trip_activity', closed)
      }
    })
    return done
  }

  /** Call on every GPS fix; logs only at the set interval, and only while at sea. */
  async onFix(fix: Fix) {
    const trip = await this.activeTrip()
    if (!trip) return false
    const towing = !!(await this.activeTow(trip.id))
    const mode = currentSegment(await this.activityFor(trip.id))?.mode ?? 'steaming'
    const since = this.steam.update(fix.sog, fix.at, mode, towing)
    if (since != null) await this.setMode(trip.id, 'steaming', since, true)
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

  private queue(table: SyncTable, row: object) {
    return this.db.outbox.add({ table, op: 'upsert', row: { ...row }, queued_at: Date.now(), attempts: 0 })
  }
}
