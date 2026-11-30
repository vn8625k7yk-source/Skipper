import { describe, expect, it } from 'vitest'
import { checksumOk, LineSplitter, parseSentence, toDegrees } from './nmea'
import { distanceNm, formatPosition, trackLengthNm } from './geo'

// Build a sentence with a correct checksum.
function nmea(body: string) {
  let s = 0
  for (const c of body) s ^= c.charCodeAt(0)
  return `$${body}*${s.toString(16).toUpperCase().padStart(2, '0')}`
}

describe('checksum', () => {
  it('accepts a known-good sentence', () => {
    expect(checksumOk('$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W*6A')).toBe(true)
  })
  it('rejects a corrupted sentence', () => {
    expect(checksumOk('$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W*6B')).toBe(false)
  })
})

describe('coordinates', () => {
  it('converts ddmm.mmmm to decimal degrees with hemisphere', () => {
    expect(toDegrees('5730.000', 'N')).toBeCloseTo(57.5, 6)
    expect(toDegrees('00147.100', 'W')).toBeCloseTo(-1.785, 6)
  })
  it('formats Peterhead the way a plotter does', () => {
    expect(formatPosition(57.503, -1.785)).toBe("57°30.18'N 001°47.10'W")
  })
})

describe('parseSentence', () => {
  it('reads RMC position, speed, course and UTC time', () => {
    const p = parseSentence(nmea('GNRMC,101530.00,A,5759.400,N,00057.000,W,3.1,070.0,301126,,,A'))
    expect(p?.kind).toBe('rmc')
    if (p?.kind !== 'rmc' || !p.fix) throw new Error('no fix')
    expect(p.fix.lat).toBeCloseTo(57.99, 4)
    expect(p.fix.lon).toBeCloseTo(-0.95, 4)
    expect(p.fix.sog).toBe(3.1)
    expect(p.fix.cog).toBe(70)
    expect(new Date(p.fix.at).toISOString()).toBe('2026-11-30T10:15:30.000Z')
  })
  it('returns no fix for a void RMC', () => {
    const p = parseSentence(nmea('GPRMC,101530.00,V,,,,,,,301126,,,N'))
    expect(p).toEqual({ kind: 'rmc', valid: false, fix: null })
  })
  it('reads GGA fix quality and satellites', () => {
    const p = parseSentence(nmea('GPGGA,101530.00,5759.400,N,00057.000,W,1,09,0.9,12.0,M,50.0,M,,'), Date.UTC(2026, 10, 30, 10, 15, 31))
    if (p?.kind !== 'gga') throw new Error('not gga')
    expect(p.quality).toEqual({ quality: 1, satellites: 9, hdop: 0.9 })
    expect(p.fix?.lat).toBeCloseTo(57.99, 4)
  })
  it('wraps GGA time across midnight using the receive time', () => {
    const p = parseSentence(nmea('GPGGA,235959.00,5759.400,N,00057.000,W,1,09,0.9,12.0,M,50.0,M,,'), Date.UTC(2026, 10, 30, 0, 0, 1))
    if (p?.kind !== 'gga' || !p.fix) throw new Error('no fix')
    expect(new Date(p.fix.at).toISOString()).toBe('2026-11-29T23:59:59.000Z')
  })
  it('reads VTG speed and course', () => {
    expect(parseSentence(nmea('GPVTG,245.0,T,,M,2.9,N,5.4,K,A'))).toEqual({ kind: 'vtg', cog: 245, sog: 2.9 })
  })
  it('ignores bad checksums and non-NMEA lines', () => {
    expect(parseSentence('$GPVTG,245.0,T,,M,2.9,N,5.4,K,A*00')).toBeNull()
    expect(parseSentence('hello')).toBeNull()
  })
})

describe('LineSplitter', () => {
  it('joins partial chunks and splits on CRLF', () => {
    const s = new LineSplitter()
    expect(s.push('$GPVTG,1')).toEqual([])
    expect(s.push('*00\r\n$GPRMC')).toEqual(['$GPVTG,1*00'])
    expect(s.push(',x\r\n')).toEqual(['$GPRMC,x'])
  })
})

describe('geo', () => {
  it('one minute of latitude is one nautical mile', () => {
    expect(distanceNm([57, -1], [57 + 1 / 60, -1])).toBeCloseTo(1, 2)
  })
  it('sums a track', () => {
    expect(trackLengthNm([[57, -1], [57 + 1 / 60, -1], [57 + 2 / 60, -1]])).toBeCloseTo(2, 2)
  })
})
