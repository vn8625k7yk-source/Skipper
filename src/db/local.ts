import Dexie, { type Table } from 'dexie'
import type { LatLon } from '../gps/geo'
import type { Conditions } from '../conditions/conditions'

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

export interface OutboxItem {
  id?: number
  table: 'trips' | 'tows' | 'positions'
  op: 'upsert'
  row: Record<string, unknown>
  queued_at: number
  attempts: number
}

export class SkipperDB extends Dexie {
  trips!: Table<Trip, string>
  tows!: Table<Tow, string>
  positions!: Table<Position, number>
  outbox!: Table<OutboxItem, number>

  constructor(name = 'skipper') {
    super(name)
    this.version(1).stores({
      trips: 'id, vessel_id, started_at, ended_at',
      tows: 'id, trip_id, shoot_at',
      positions: '++id, [vessel_id+at], at',
      outbox: '++id, queued_at',
    })
  }
}

export const uuid = () => crypto.randomUUID()
