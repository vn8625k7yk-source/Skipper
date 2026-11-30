/**
 * Steaming or fishing, for time and fuel analysis.
 * A trip starts out steaming. Shoot switches it to fishing. Between tows, a
 * prolonged run above the set speed (default over 4 kn for 10 minutes) switches
 * it back to steaming, back-dated to when the run began. The next Shoot makes it
 * fishing again. The same settings are kept on the vessel (migration 0005).
 */

export type Mode = 'steaming' | 'fishing'

export interface ModeSettings {
  /** steaming once speed stays above this (knots) */
  speedKn: number
  /** ...for at least this long (minutes) */
  minutes: number
  /** fuel estimates until a flow meter is fitted (litres per hour) */
  steamLph: number
  fishLph: number
}

export const DEFAULT_MODE_SETTINGS: ModeSettings = { speedKn: 4, minutes: 10, steamLph: 50, fishLph: 42 }

/** A dip below the speed shorter than this (GPS noise, a turn) does not restart the clock. */
export const DIP_GRACE_MS = 60_000

export interface ActivitySegment {
  id: string
  trip_id: string
  mode: Mode
  started_at: number
  ended_at: number | null
  /** true when the app switched to steaming from speed, false when the skipper's Start trip or Shoot did */
  auto: boolean
}

/** Watches speed between tows and says when the boat has been steaming long enough to log it. */
export class SteamWatch {
  private fastSince: number | null = null
  private lastFast: number | null = null

  constructor(private settings: ModeSettings = DEFAULT_MODE_SETTINGS) {}

  setSettings(s: ModeSettings) { this.settings = s }
  reset() { this.fastSince = null; this.lastFast = null }

  /**
   * Feed every fix. Returns the time steaming began when it should switch now,
   * otherwise null. Only acts in fishing mode with no tow in the water.
   */
  update(sog: number | null, at: number, mode: Mode, towing: boolean): number | null {
    if (towing || mode !== 'fishing') { this.reset(); return null }
    if (sog != null && sog > this.settings.speedKn) {
      if (this.fastSince == null) this.fastSince = at
      this.lastFast = at
    } else if (this.lastFast == null || at - this.lastFast > DIP_GRACE_MS) {
      this.reset()
      return null
    }
    if (this.fastSince != null && at - this.fastSince >= this.settings.minutes * 60_000) {
      const since = this.fastSince
      this.reset()
      return since
    }
    return null
  }
}

/** Time and estimated fuel in each mode. Open segments run to `until` (trip end or now). */
export function modeTotals(segments: ActivitySegment[], until: number, s: ModeSettings = DEFAULT_MODE_SETTINGS) {
  const ms: Record<Mode, number> = { steaming: 0, fishing: 0 }
  for (const g of segments) ms[g.mode] += Math.max(0, (g.ended_at ?? until) - g.started_at)
  return {
    steamingMs: ms.steaming,
    fishingMs: ms.fishing,
    steamLitres: Math.round(ms.steaming / 3600e3 * s.steamLph),
    fishLitres: Math.round(ms.fishing / 3600e3 * s.fishLph),
  }
}

export const currentSegment = (segments: ActivitySegment[]) =>
  [...segments].sort((a, b) => a.started_at - b.started_at).find(g => g.ended_at === null) ?? null
