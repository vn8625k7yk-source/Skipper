/**
 * Moon phase and the springs/neaps cycle, worked out from the date alone, so it
 * needs no internet and can be filled in for old tows too.
 *
 * Springs come a day or two after new and full moon, and neaps a day or two
 * after the half moons ("age of the tide"). Around the UK the lag is about
 * 1.5 to 2 days; SPRINGS_LAG_DAYS can be set per area later from real tide tables.
 *
 * Moon position: Meeus, Astronomical Algorithms, ch. 47/48 (main terms only),
 * good to about an hour on the time of new and full moon.
 */
export const SPRINGS_LAG_DAYS = 1.5
const DAY = 86_400_000
const rad = Math.PI / 180
const norm = (d: number) => ((d % 360) + 360) % 360

/** Sun–moon elongation in degrees, 0 = new moon, 90 = first quarter, 180 = full, 270 = last quarter. */
export function moonElongation(at: number): number {
  const T = (at / DAY + 2440587.5 - 2451545.0) / 36525
  const D = norm(297.8501921 + 445267.1114034 * T - 0.0018819 * T * T)
  const M = norm(357.5291092 + 35999.0502909 * T)
  const Mp = norm(134.9633964 + 477198.8675055 * T + 0.0087414 * T * T)
  const i = 180 - D
    - 6.289 * Math.sin(Mp * rad) + 2.1 * Math.sin(M * rad)
    - 1.274 * Math.sin((2 * D - Mp) * rad) - 0.658 * Math.sin(2 * D * rad)
    - 0.214 * Math.sin(2 * Mp * rad) - 0.11 * Math.sin(D * rad)
  return norm(180 - i)
}

/** Fraction of the moon's face lit, 0 to 1. */
export const illumination = (at: number) => (1 - Math.cos(moonElongation(at) * rad)) / 2

/**
 * Most recent time at or before `at` that the elongation passed offsetDeg or offsetDeg + 180.
 * offset 0 = new or full moon (springs), offset 90 = half moon (neaps).
 */
function lastCrossing(at: number, offsetDeg: number): number {
  const past = (t: number) => norm(moonElongation(t) - offsetDeg) % 180 // degrees past the last crossing
  // within the formula's error just before a crossing: count it as now
  if (past(at) > 177) return at
  // step back 6 hours at a time until the crossing is passed, then bisect
  const STEP = 6 * 3600e3
  let hi = at, lo = at - STEP, pHi = past(hi)
  for (let k = 0; k < 80; k++) {
    const pLo = past(lo)
    if (pLo > pHi + 90) break // wrapped: the crossing is between lo and hi
    hi = lo; pHi = pLo; lo -= STEP
  }
  for (let k = 0; k < 20; k++) {
    const mid = (lo + hi) / 2
    if (past(mid) > past(hi) + 90) lo = mid
    else hi = mid
  }
  return hi
}

export type PhaseName = 'New moon' | 'Waxing crescent' | 'First quarter' | 'Waxing gibbous' | 'Full moon' | 'Waning gibbous' | 'Last quarter' | 'Waning crescent'
const PHASES: PhaseName[] = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent']

export function phaseName(at: number): PhaseName {
  return PHASES[Math.floor(norm(moonElongation(at) + 22.5) / 45) % 8]
}

/** Springs, neaps, or in between: "making" (getting bigger towards springs) or "taking off" (dropping towards neaps). */
export type TideCycle = 'springs' | 'taking off' | 'neaps' | 'making'

export interface TideCycleInfo {
  cycle: TideCycle
  /** Days since the last spring peak and the last neap peak (one decimal). */
  days_since_springs: number
  days_since_neaps: number
  /** Days until the next spring and neap peaks. */
  days_to_springs: number
  days_to_neaps: number
  /** 1 at the top of springs, 0 at the bottom of neaps: a number to compare tows by. */
  spring_ratio: number
  /** Short label for screens, e.g. "Springs +1", "Making, springs in 3". */
  label: string
}

const r1 = (n: number) => Math.round(n * 10) / 10

export function tideCycle(at: number, lagDays = SPRINGS_LAG_DAYS): TideCycleInfo {
  // the tide cycle is the moon cycle shifted later by the lag
  const t = at - lagDays * DAY
  const lastSyzygy = lastCrossing(t, 0) // new or full moon
  const lastQuad = lastCrossing(t, 90) // half moon
  const half = 29.530589 / 2
  const sinceSprings = (t - lastSyzygy) / DAY
  const sinceNeaps = (t - lastQuad) / DAY
  const toSprings = Math.max(0, half - sinceSprings)
  const toNeaps = Math.max(0, half - sinceNeaps)
  const e = moonElongation(t)
  const ratio = (1 + Math.cos(2 * e * rad)) / 2
  let cycle: TideCycle
  if (sinceSprings <= 1.5 || toSprings <= 1.5) cycle = 'springs'
  else if (sinceNeaps <= 1.5 || toNeaps <= 1.5) cycle = 'neaps'
  else cycle = sinceSprings < sinceNeaps ? 'taking off' : 'making'
  const d = (n: number) => Math.round(n)
  const label =
    cycle === 'springs' ? (sinceSprings <= toSprings ? `Springs +${d(sinceSprings)}` : `Springs −${d(toSprings)}`)
    : cycle === 'neaps' ? (sinceNeaps <= toNeaps ? `Neaps +${d(sinceNeaps)}` : `Neaps −${d(toNeaps)}`)
    : cycle === 'making' ? `Making, springs in ${d(toSprings)}`
    : `Taking off, neaps in ${d(toNeaps)}`
  return {
    cycle, label, spring_ratio: Math.round(ratio * 100) / 100,
    days_since_springs: r1(sinceSprings), days_since_neaps: r1(sinceNeaps),
    days_to_springs: r1(toSprings), days_to_neaps: r1(toNeaps),
  }
}

/** Times of the most recent new or full moon and half moon at or before `at`. */
export const lastNewOrFullMoon = (at: number) => lastCrossing(at, 0)
export const lastHalfMoon = (at: number) => lastCrossing(at, 90)
