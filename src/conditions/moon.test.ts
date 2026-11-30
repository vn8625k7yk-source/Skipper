import { describe, expect, it } from 'vitest'
import { lastHalfMoon, lastNewOrFullMoon, phaseName, tideCycle } from './moon'

const at = (s: string) => Date.parse(s)
const hoursOff = (a: number, b: string) => Math.abs(a - at(b)) / 3600e3

// Published moon phases (UTC), e.g. HM Nautical Almanac Office / timeanddate
describe('moon phases', () => {
  it('finds new and full moons to within a couple of hours', () => {
    expect(hoursOff(lastNewOrFullMoon(at('2024-01-12T12:00Z')), '2024-01-11T11:57Z')).toBeLessThan(2)
    expect(hoursOff(lastNewOrFullMoon(at('2024-01-27T00:00Z')), '2024-01-25T17:54Z')).toBeLessThan(2)
    expect(hoursOff(lastNewOrFullMoon(at('2025-03-20T00:00Z')), '2025-03-14T06:55Z')).toBeLessThan(2)
  })

  it('finds half moons', () => {
    expect(hoursOff(lastHalfMoon(at('2024-01-20T00:00Z')), '2024-01-18T03:53Z')).toBeLessThan(2)
  })

  it('names the phase', () => {
    expect(phaseName(at('2024-01-25T18:00Z'))).toBe('Full moon')
    expect(phaseName(at('2024-01-18T04:00Z'))).toBe('First quarter')
  })
})

describe('springs and neaps', () => {
  it('is springs a day or two after full moon', () => {
    const c = tideCycle(at('2024-01-27T06:00Z')) // full moon 25th 17:54, peak about 27th 06:00
    expect(c.cycle).toBe('springs')
    expect(c.days_since_springs).toBeLessThan(0.5)
    expect(c.spring_ratio).toBeGreaterThan(0.95)
    expect(c.label).toBe('Springs +0')
  })

  it('is neaps a day or two after the half moon', () => {
    const c = tideCycle(at('2024-01-19T16:00Z')) // first quarter 18th 03:53
    expect(c.cycle).toBe('neaps')
    expect(c.spring_ratio).toBeLessThan(0.05)
  })

  it('is making between neaps and springs, and taking off after springs', () => {
    expect(tideCycle(at('2024-01-23T00:00Z')).cycle).toBe('making')
    expect(tideCycle(at('2024-01-31T00:00Z')).cycle).toBe('taking off')
  })

  it('counts days both ways round the cycle', () => {
    const c = tideCycle(at('2024-01-23T00:00Z'))
    expect(c.days_since_neaps + c.days_to_neaps).toBeCloseTo(14.8, 0)
    expect(c.days_to_springs).toBeGreaterThan(3)
    expect(c.days_to_springs).toBeLessThan(5)
  })
})
