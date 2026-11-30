import { describe, expect, it } from 'vitest'
import { Gps, simulatedSentences } from './sources'

describe('Gps feed', () => {
  it('combines RMC and GGA from the simulator sentences into one fix', () => {
    const g = new Gps()
    const at = Date.UTC(2026, 10, 30, 10, 0, 0)
    simulatedSentences([57.99, -0.95], 3.1, 70, at).forEach(l => g.handleLine(l, at))
    expect(g.state.fix?.lat).toBeCloseTo(57.99, 4)
    expect(g.state.fix?.lon).toBeCloseTo(-0.95, 4)
    expect(g.state.fix?.sog).toBe(3.1)
    expect(g.state.quality?.satellites).toBe(9)
    expect(g.state.fix?.at).toBe(at)
  })
  it('keeps the last 20 raw lines for diagnostics, including bad ones', () => {
    const g = new Gps()
    for (let i = 0; i < 25; i++) g.handleLine(`junk ${i}`)
    expect(g.state.raw).toHaveLength(20)
    expect(g.state.raw.at(-1)).toBe('junk 24')
    expect(g.state.fix).toBeNull()
  })
})
