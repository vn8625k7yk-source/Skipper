/**
 * NMEA 0183 parser for the sentences Skipper needs from a GPS:
 * RMC (position, speed, course, date/time), GGA (fix quality, satellites)
 * and VTG (speed and course). Talker IDs (GP, GN, GL, GA, ...) are ignored.
 */

export interface Fix {
  /** UTC epoch milliseconds from the GPS, or receive time when the GPS has no date yet. */
  at: number
  lat: number
  lon: number
  /** Speed over ground, knots. */
  sog: number | null
  /** Course over ground, degrees true. */
  cog: number | null
}

export interface FixQuality {
  quality: number // 0 = no fix, 1 = GPS, 2 = DGPS, ...
  satellites: number
  hdop: number | null
}

export type Parsed =
  | { kind: 'rmc'; valid: boolean; fix: Fix | null }
  | { kind: 'gga'; fix: Omit<Fix, 'sog' | 'cog'> | null; quality: FixQuality }
  | { kind: 'vtg'; sog: number | null; cog: number | null }
  | { kind: 'other'; type: string }

/** True when the sentence's *hh checksum matches, or when it carries no checksum. */
export function checksumOk(sentence: string): boolean {
  const s = sentence.trim()
  const star = s.lastIndexOf('*')
  if (star === -1) return true
  const body = s.slice(s.startsWith('$') || s.startsWith('!') ? 1 : 0, star)
  let sum = 0
  for (let i = 0; i < body.length; i++) sum ^= body.charCodeAt(i)
  return sum === parseInt(s.slice(star + 1, star + 3), 16)
}

/** ddmm.mmmm + hemisphere to signed decimal degrees. */
export function toDegrees(value: string, hemi: string): number | null {
  if (!value || !hemi) return null
  const dot = value.indexOf('.')
  const degLen = (dot === -1 ? value.length : dot) - 2
  if (degLen < 1) return null
  const deg = Number(value.slice(0, degLen))
  const min = Number(value.slice(degLen))
  if (!Number.isFinite(deg) || !Number.isFinite(min)) return null
  const dd = deg + min / 60
  return hemi === 'S' || hemi === 'W' ? -dd : dd
}

function num(v: string | undefined): number | null {
  if (v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function utc(time: string, date: string | null, fallback: number): number {
  if (!time || time.length < 6) return fallback
  const hh = +time.slice(0, 2), mm = +time.slice(2, 4), ss = Number(time.slice(4))
  if (date && date.length === 6) {
    const d = +date.slice(0, 2), mo = +date.slice(2, 4), y = 2000 + +date.slice(4, 6)
    return Date.UTC(y, mo - 1, d, hh, mm, 0) + Math.round(ss * 1000)
  }
  // No date (GGA): use today's UTC date from the receive time, wrapping near midnight.
  const f = new Date(fallback)
  let t = Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), f.getUTCDate(), hh, mm, 0) + Math.round(ss * 1000)
  if (t - fallback > 12 * 3600e3) t -= 86400e3
  if (fallback - t > 12 * 3600e3) t += 86400e3
  return t
}

export function parseSentence(line: string, receivedAt = Date.now()): Parsed | null {
  const s = line.trim()
  if (!s.startsWith('$') || !checksumOk(s)) return null
  const star = s.lastIndexOf('*')
  const f = s.slice(1, star === -1 ? undefined : star).split(',')
  const type = f[0].slice(-3)

  if (type === 'RMC') {
    const valid = f[2] === 'A'
    const lat = toDegrees(f[3], f[4]), lon = toDegrees(f[5], f[6])
    if (!valid || lat === null || lon === null) return { kind: 'rmc', valid, fix: null }
    return {
      kind: 'rmc', valid,
      fix: { at: utc(f[1], f[9] ?? null, receivedAt), lat, lon, sog: num(f[7]), cog: num(f[8]) },
    }
  }
  if (type === 'GGA') {
    const quality: FixQuality = { quality: num(f[6]) ?? 0, satellites: num(f[7]) ?? 0, hdop: num(f[8]) }
    const lat = toDegrees(f[2], f[3]), lon = toDegrees(f[4], f[5])
    const fix = quality.quality > 0 && lat !== null && lon !== null ? { at: utc(f[1], null, receivedAt), lat, lon } : null
    return { kind: 'gga', fix, quality }
  }
  if (type === 'VTG') {
    // $GPVTG,cogT,T,cogM,M,sogKn,N,sogKmh,K,mode
    return { kind: 'vtg', cog: num(f[1]), sog: num(f[5]) }
  }
  return { kind: 'other', type }
}

/** Splits a byte/text stream into NMEA lines; tolerates CR, LF or CRLF and partial chunks. */
export class LineSplitter {
  private buf = ''
  push(chunk: string): string[] {
    this.buf += chunk
    const parts = this.buf.split(/\r\n|\r|\n/)
    this.buf = parts.pop() ?? ''
    if (this.buf.length > 4096) this.buf = '' // garbage guard (wrong baud rate)
    return parts.filter(p => p.length > 0)
  }
}
