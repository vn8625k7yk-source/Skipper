import Dexie, { type Table } from 'dexie'
import type { LatLon } from '../gps/geo'
import type { Conditions } from '../conditions/conditions'
import type { ActivitySegment } from '../trips/activity'
import type { Obstruction } from '../trips/obstructions'
import type { Catalog } from '../settings/catalog'

/**
 * On-device database. Everything is written here first so the wheelhouse keeps
 * working with no signal; the outbox is uploaded to Supabase when online.
 * IDs are UUIDs made on the device. Field names match supabase/migrations.
 */

export interface Trip {
  id: string
  vessel_id: string
  number: number
  skipper_id: string | null
  started_at: number
  ended_at: number | null
  departure_port: string | null
  landing_port: string | null
  target_species: string | null
  fuel_onboard_start: number | null
  /** moon, springs/neaps (and later tide and weather) when the trip started */
  start_conditions?: Conditions | null
}

export interface Tow {
  id: string
  trip_id: string
  number: number
  shoot_at: number
  haul_at: number | null
  shoot_position: LatLon
  haul_position: LatLon | null
  track: LatLon[]
  speed_kn: number | null
  heading: number | null
  distance_nm: number | null
  /** moon, springs/neaps (and later tide and weather) at shoot and haul */
  shoot_conditions?: Conditions | null
  haul_conditions?: Conditions | null
}

export interface Position {
  id?: number
  vessel_id: string
  at: number
  lat: number
  lon: number
  sog: number | null
  cog: number | null
}

/** A port the vessel added to the list (built-in ports are in trips/ports.ts). */
export interface VesselPort {
  id: string
  vessel_id: string
  name: string
  added_at: number
}

export type { ActivitySegment }

/** The skipper's species, grades, markets and cost categories (one row per vessel). */
export interface VesselCatalog { vessel_id: string; catalog: Catalog; updated_at: number }

export type { Obstruction }

export type SyncTable = 'trips' | 'tows' | 'trip_activity' | 'positions' | 'vessel_ports' | 'obstructions' | 'vessel_catalog'

export interface OutboxItem {
  id?: number
  table: SyncTable
  op: 'upsert' | 'delete'
  row: Record<string, unknown>
  queued_at: number
  attempts: number
}

export class SkipperDB extends Dexie {
  trips!: Table<Trip, string>
  tows!: Table<Tow, string>
  positions!: Table<Position, number>
  outbox!: Table<OutboxItem, number>
  activity!: Table<ActivitySegment, string>
  ports!: Table<VesselPort, string>
  obstructions!: Table<Obstruction, string>
  catalog!: Table<VesselCatalog, string>

  constructor(name = 'skipper') {
    super(name)
    this.version(1).stores({
      trips: 'id, vessel_id, started_at, ended_at',
      tows: 'id, trip_id, shoot_at',
      positions: '++id, [vessel_id+at], at',
      outbox: '++id, queued_at',
    })
    this.version(2).stores({
      activity: 'id, trip_id, started_at',
      ports: 'id, vessel_id',
    })
    this.version(3).stores({
      obstructions: 'id, vessel_id',
      catalog: 'vessel_id',
    })
  }
}

export const uuid = () => crypto.randomUUID()
