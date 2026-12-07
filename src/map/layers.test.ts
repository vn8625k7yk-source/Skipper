import { describe, expect, it } from 'vitest'
import type { Tow, Trip } from '../db/local'
import { defaultLayers, pickYear, showTrip, towsToShow, tripYears, tripsInYear } from './layers'

const trip = (id: string, y: number): Trip => ({ id, vessel_id: 'v', number: 1, skipper_id: null, started_at: Date.UTC(y, 5, 1), ended_at: Date.UTC(y, 5, 4), departure_port: null, landing_port: null, target_species: null, fuel_onboard_start: null })
const tow = (id: string, tripId: string, hauled = true): Tow => ({ id, trip_id: tripId, number: 1, shoot_at: 0, haul_at: hauled ? 1 : null, shoot_position: [57, -1], haul_position: null, track: [], speed_kn: null, heading: null, distance_nm: null })

describe('chart layers', () => {
  const trips = [trip('a', 2025), trip('b', 2026), trip('c', 2026)]
  const tows = [tow('a1', 'a'), tow('b1', 'b'), tow('c1', 'c'), tow('c2', 'c', false)]
  const l = { ...defaultLayers(Date.UTC(2026, 11, 7)) }
  it('filters by year and trip, and always shows the tow in the water', () => {
    expect(towsToShow(tows, trips, l).map(w => w.id)).toEqual(['b1', 'c1', 'c2'])
    expect(towsToShow(tows, trips, { ...l, year: 'all' }).map(w => w.id)).toEqual(['a1', 'b1', 'c1', 'c2'])
    expect(towsToShow(tows, trips, { ...l, trip: 'b' }).map(w => w.id)).toEqual(['b1', 'c2'])
    expect(towsToShow(tows, trips, { ...l, tows: false }).map(w => w.id)).toEqual(['c2'])
  })
  it('offers years and trips, and resets the trip when the year changes', () => {
    expect(tripYears(trips)).toEqual([2026, 2025])
    expect(tripsInYear(trips, 2025).map(t => t.id)).toEqual(['a'])
    expect(pickYear(showTrip(l, trips[0]), 2026)).toMatchObject({ year: 2026, trip: 'all' })
    expect(showTrip({ ...l, tows: false }, trips[0])).toMatchObject({ tows: true, year: 2025, trip: 'a' })
  })
})
