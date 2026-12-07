/** What the chart shows: tows on or off, one year or all, one trip or all, AIS and fasteners on or off. */
import type { Tow, Trip } from '../db/local'

export interface ChartLayers { tows: boolean; year: number | 'all'; trip: string | 'all'; ais: boolean; obstructions: boolean }

export const defaultLayers = (at = Date.now()): ChartLayers => ({ tows: true, year: new Date(at).getFullYear(), trip: 'all', ais: true, obstructions: true })

const yearOf = (ms: number) => new Date(ms).getFullYear()

/** Years with trips, newest first, for the Year picker. */
export const tripYears = (trips: Trip[]) => [...new Set(trips.map(t => yearOf(t.started_at)))].sort((a, b) => b - a)

/** Trips offered in the Trip picker for the chosen year, newest first. */
export const tripsInYear = (trips: Trip[], year: ChartLayers['year']) =>
  trips.filter(t => year === 'all' || yearOf(t.started_at) === year).sort((a, b) => b.started_at - a.started_at)

/** Tows to draw. A tow still in the water always shows. */
export function towsToShow(tows: Tow[], trips: Trip[], l: ChartLayers) {
  const tripOf = new Map(trips.map(t => [t.id, t]))
  return tows.filter(w => {
    if (w.haul_at === null) return true
    if (!l.tows) return false
    const t = tripOf.get(w.trip_id)
    if (!t) return false
    return (l.year === 'all' || yearOf(t.started_at) === l.year) && (l.trip === 'all' || t.id === l.trip)
  })
}

/** Starting a trip shows just that trip. Changing the year resets the trip to all. */
export const showTrip = (l: ChartLayers, t: Trip): ChartLayers => ({ ...l, tows: true, year: yearOf(t.started_at), trip: t.id })
export const pickYear = (l: ChartLayers, year: ChartLayers['year']): ChartLayers => ({ ...l, year, trip: 'all' })
