/**
 * Obstructions: the Fast button drops one where the gear came fast, and the skipper
 * edits it (name, what it is, depth, damage, notes, and drags it to the right place).
 * They stay on the chart for every later trip and warn when shooting or towing near one.
 * Stored in `obstructions` (migration 0006).
 */
import { distanceNm, type LatLon } from '../gps/geo'

export const OBSTRUCTION_KINDS = ['Came fast', 'Wreck', 'Rock / hard ground', 'Lost gear', 'Cable / pipeline', 'Other'] as const
export type ObstructionKind = typeof OBSTRUCTION_KINDS[number]

export interface Obstruction {
  id: string
  vessel_id: string
  lat: number
  lon: number
  kind: ObstructionKind
  name: string
  depth: string | null
  damage: string | null
  notes: string | null
  trip_id: string | null
  tow_id: string | null
  /** when the gear came fast (or the mark was made) */
  marked_at: number
  /** when the gear came free, if it was a fast */
  freed_at: number | null
  marked_by: string | null
}

/** Warn within this distance when shooting or towing. */
export const WARN_WITHIN_NM = 1

/** Obstructions within `within` nm of a position, nearest first. */
export function nearObstructions(pos: LatLon, list: Obstruction[], within = WARN_WITHIN_NM, ignore: string[] = []) {
  return list
    .filter(o => !ignore.includes(o.id))
    .map(o => ({ o, nm: distanceNm(pos, [o.lat, o.lon]) }))
    .filter(x => x.nm <= within)
    .sort((a, b) => a.nm - b.nm)
}

/** Checks the skipper's edits before saving; returns a message, or null if fine. */
export function checkObstruction(o: Pick<Obstruction, 'name' | 'kind' | 'lat' | 'lon'>) {
  if (!o.name.trim()) return 'Give it a name'
  if (!OBSTRUCTION_KINDS.includes(o.kind)) return 'Choose what it is'
  if (!(Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180)) return 'The position is not valid'
  return null
}
