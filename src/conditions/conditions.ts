import { illumination, phaseName, tideCycle, type PhaseName, type TideCycle } from './moon'

/**
 * Conditions saved with each trip start, shoot and haul, so tows can later be
 * compared by springs/neaps, tide and weather.
 *
 * Filled now, with no internet: moon phase and the springs/neaps cycle.
 * Filled later from online sources when there is a signal (null until then):
 * - tide times and heights: UK Hydrographic Office Admiralty Tidal API
 * - wind, sea state and swell: Open-Meteo marine and forecast APIs (Met Office models for the UK)
 */
export interface Conditions {
  at: number
  moon_phase: PhaseName
  moon_illumination: number
  tide_cycle: TideCycle
  tide_label: string
  days_since_springs: number
  days_since_neaps: number
  days_to_springs: number
  days_to_neaps: number
  spring_ratio: number
  // from tide tables (later)
  tide_state: 'flood' | 'ebb' | 'slack' | null
  hours_from_hw: number | null
  hw_port: string | null
  // from weather (later)
  wind_dir_deg: number | null
  wind_kn: number | null
  wave_m: number | null
}

export function conditionsAt(at: number): Conditions {
  const c = tideCycle(at)
  return {
    at,
    moon_phase: phaseName(at),
    moon_illumination: Math.round(illumination(at) * 100) / 100,
    tide_cycle: c.cycle,
    tide_label: c.label,
    days_since_springs: c.days_since_springs,
    days_since_neaps: c.days_since_neaps,
    days_to_springs: c.days_to_springs,
    days_to_neaps: c.days_to_neaps,
    spring_ratio: c.spring_ratio,
    tide_state: null, hours_from_hw: null, hw_port: null,
    wind_dir_deg: null, wind_kn: null, wave_m: null,
  }
}
