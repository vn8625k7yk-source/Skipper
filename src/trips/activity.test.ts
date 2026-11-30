import { describe, expect, it } from 'vitest'
import { DEFAULT_MODE_SETTINGS, SteamWatch, modeTotals, type ActivitySegment } from './activity'

const T0 = Date.UTC(2026, 10, 30, 6, 0, 0)
const min = (m: number) => T0 + m * 60_000

describe('steaming between tows', () => {
  it('switches after 10 minutes over 4 knots, back-dated to when the run began', () => {
    const w = new SteamWatch()
    let hit: number | null = null
    for (let m = 0; m <= 12 && hit == null; m++) hit = w.update(m < 2 ? 2 : 9, min(m), 'fishing', false)
    expect(hit).toBe(min(2))
  })

  it('ignores short bursts, and never acts while towing or already steaming', () => {
    const w = new SteamWatch()
    for (let m = 0; m < 5; m++) expect(w.update(9, min(m), 'fishing', false)).toBeNull()
    for (let m = 5; m < 10; m++) expect(w.update(2, min(m), 'fishing', false)).toBeNull()
    for (let m = 10; m < 19; m++) expect(w.update(9, min(m), 'fishing', false)).toBeNull()
    expect(w.update(9, min(30), 'fishing', true)).toBeNull()
    expect(w.update(9, min(60), 'steaming', false)).toBeNull()
  })

  it('a dip under a minute does not restart the clock', () => {
    const w = new SteamWatch()
    w.update(9, min(0), 'fishing', false)
    w.update(9, min(4), 'fishing', false)
    w.update(3, min(4) + 30_000, 'fishing', false)
    expect(w.update(9, min(10), 'fishing', false)).toBe(min(0))
  })

  it('uses the vessel settings', () => {
    const w = new SteamWatch({ ...DEFAULT_MODE_SETTINGS, speedKn: 6, minutes: 20 })
    for (let m = 0; m <= 30; m++) expect(w.update(5.5, min(m), 'fishing', false)).toBeNull()
    w.update(7, min(31), 'fishing', false)
    expect(w.update(7, min(45), 'fishing', false)).toBeNull()
    expect(w.update(7, min(51), 'fishing', false)).toBe(min(31))
  })
})

describe('time and fuel by mode', () => {
  it('adds up each mode, open segments to now', () => {
    const seg = (mode: 'steaming' | 'fishing', a: number, b: number | null): ActivitySegment => ({ id: String(a), trip_id: 't', mode, started_at: min(a), ended_at: b == null ? null : min(b), auto: false })
    const t = modeTotals([seg('steaming', 0, 120), seg('fishing', 120, 600), seg('steaming', 600, null)], min(660))
    expect(t.steamingMs).toBe(180 * 60_000)
    expect(t.fishingMs).toBe(480 * 60_000)
    expect(t.steamLitres).toBe(150)
    expect(t.fishLitres).toBe(336)
  })
})
