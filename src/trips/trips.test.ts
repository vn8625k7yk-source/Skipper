import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { SkipperDB } from '../db/local'
import { TripService } from './trips'
import type { Fix } from '../gps/nmea'

const T0 = Date.UTC(2026, 10, 30, 6, 0, 0)
const fix = (min: number, lat: number, lon = -0.95): Fix => ({ at: T0 + min * 60_000, lat, lon, sog: 3, cog: 0 })

let db: SkipperDB, svc: TripService
beforeEach(async () => {
  db = new SkipperDB(`test-${Math.random()}`)
  svc = new TripService(db, 'vessel-1')
})

describe('trip, shoot and haul', () => {
  it('numbers trips per year and refuses a second active trip', async () => {
    const t = await svc.startTrip({ at: T0, departurePort: 'Peterhead' })
    expect(t.number).toBe(1)
    await expect(svc.startTrip({ at: T0 })).rejects.toThrow(/already running/)
  })

  it('records a tow with its track, distance and average speed', async () => {
    await svc.startTrip({ at: T0 })
    const tow = await svc.shoot(fix(0, 57.9))
    expect(tow.number).toBe(1)
    // 3 hours north at 1 minute of latitude every 20 minutes = 3 nm/h
    for (let m = 15; m < 180; m += 15) await svc.onFix(fix(m, 57.9 + m / 20 / 60))
    const done = await svc.haul(fix(180, 57.9 + 9 / 60))
    expect(done.haul_at).toBe(T0 + 180 * 60_000)
    expect(done.track.length).toBeGreaterThan(10)
    expect(done.distance_nm).toBeCloseTo(9, 1)
    expect(done.speed_kn).toBeCloseTo(3, 1)
  })

  it('saves moon and springs/neaps with the trip, the shoot and the haul', async () => {
    const trip = await svc.startTrip({ at: T0 })
    expect(trip.start_conditions?.tide_label).toBeTruthy()
    const tow = await svc.shoot(fix(0, 57.9))
    expect(['springs', 'taking off', 'neaps', 'making']).toContain(tow.shoot_conditions?.tide_cycle)
    expect(tow.haul_conditions).toBeNull()
    const done = await svc.haul(fix(180, 57.95))
    expect(done.haul_conditions!.days_since_springs).toBeCloseTo(tow.shoot_conditions!.days_since_springs + 0.1, 0)
  })

  it('refuses to shoot twice or end the trip with gear in the water', async () => {
    await svc.startTrip({ at: T0 })
    await svc.shoot(fix(0, 57.9))
    await expect(svc.shoot(fix(1, 57.9))).rejects.toThrow(/Haul it first/)
    await expect(svc.endTrip('Peterhead')).rejects.toThrow(/Haul the tow/)
  })

  it('logs positions at sea every 30 s, every 15 s while towing, never in port', async () => {
    expect(await svc.onFix(fix(0, 57.5))).toBe(false) // no trip
    await svc.startTrip({ at: T0 })
    expect(await svc.onFix({ ...fix(0, 57.5), at: T0 + 1_000 })).toBe(true)
    expect(await svc.onFix({ ...fix(0, 57.5), at: T0 + 20_000 })).toBe(false)
    expect(await svc.onFix({ ...fix(0, 57.5), at: T0 + 31_000 })).toBe(true)
    await svc.shoot({ ...fix(0, 57.5), at: T0 + 40_000 })
    expect(await svc.onFix({ ...fix(0, 57.5), at: T0 + 56_000 })).toBe(true)
  })

  it('queues every write for upload', async () => {
    await svc.startTrip({ at: T0 })
    await svc.shoot(fix(0, 57.9))
    await svc.haul(fix(60, 57.95))
    await svc.endTrip('Fraserburgh', T0 + 2 * 3600e3)
    const tables = (await db.outbox.toArray()).map(o => o.table)
    expect(tables.filter(t => t === 'trips')).toHaveLength(2)
    expect(tables.filter(t => t === 'tows')).toHaveLength(2)
    expect(tables.filter(t => t === 'positions').length).toBeGreaterThanOrEqual(2)
  })
})

describe('steaming and fishing', () => {
  const at = (min: number, sog: number, lat = 57.9): Fix => ({ at: T0 + min * 60_000, lat, lon: -0.95, sog, cog: 0 })
  it('steams from the start, fishes from Shoot, steams again after 10 min over 4 kn', async () => {
    const trip = await svc.startTrip({ at: T0 })
    await svc.shoot(at(120, 3))
    await svc.haul(at(300, 3))
    for (let m = 301; m <= 320; m++) await svc.onFix(at(m, m < 305 ? 2 : 9.5))
    await svc.endTrip('Buckie', T0 + 400 * 60_000)
    const segs = await svc.activityFor(trip.id)
    expect(segs.map(s => [s.mode, (s.started_at - T0) / 60_000, s.ended_at && (s.ended_at - T0) / 60_000, s.auto])).toEqual([
      ['steaming', 0, 120, false],
      ['fishing', 120, 305, false],
      ['steaming', 305, 400, true],
    ])
    expect((await db.outbox.toArray()).some(i => i.table === 'trip_activity')).toBe(true)
  })
})

describe('ports', () => {
  it('adds a port once and keeps it on the list', async () => {
    expect(await svc.addPort('  lerwick')).toBe('Lerwick')
    expect(await svc.addPort('LERWICK')).toBe('Lerwick')
    expect(await svc.addPort('buckie')).toBe('Buckie')
    const list = await svc.ports()
    expect(list.at(-1)).toBe('Lerwick')
    expect(list.filter(p => p === 'Lerwick')).toHaveLength(1)
    expect(await new TripService(db, 'other-vessel').ports()).not.toContain('Lerwick')
  })
})

describe('fast and obstructions', () => {
  it('marks a fast on the tow, logs when free, warns near it next time, and keeps edits', async () => {
    const trip = await svc.startTrip({ at: T0 })
    await expect(svc.fast(fix(5, 57.9))).rejects.toThrow(/tow in the water/)
    await svc.shoot(fix(10, 57.9))
    const o = await svc.fast({ ...fix(40, 57.91), sog: 0.4 }, 'peter')
    expect(o).toMatchObject({ kind: 'Came fast', trip_id: trip.id, name: 'Fast · trip 1 tow 1', lat: 57.91 })
    const free = await svc.freed(o.id, T0 + 65 * 60_000)
    expect((free.freed_at! - free.marked_at) / 60_000).toBe(25)
    await svc.updateObstruction({ ...free, name: ' Rock south of wreck ', kind: 'Rock / hard ground', lat: 57.912, depth: '64 fm', notes: 'Came free going astern' })
    await expect(svc.updateObstruction({ ...free, name: '' })).rejects.toThrow(/name/)
    const near = await svc.obstructionsNear(fix(200, 57.92))
    expect(near.map(x => x.o.name)).toEqual(['Rock south of wreck'])
    expect(near[0].nm).toBeLessThan(1)
    await svc.deleteObstruction(o.id)
    expect(await svc.obstructions()).toEqual([])
  })

  it('keeps the skipper\'s species and grades, and refuses mistakes', async () => {
    const c = await svc.catalog()
    expect(c.species[0].name).toBe('Nephrops')
    c.species.push({ name: 'Lemon sole', unit: 'box', kg_per_unit: 35, in_use: true, grades: [{ name: 'Small', price_per_kg: 6 }] })
    await svc.saveCatalog(c)
    expect((await svc.catalog()).species.at(-1)!.grades[0].name).toBe('Small')
    c.species[2].grades.push({ name: 'sprag', price_per_kg: 4 })
    await expect(svc.saveCatalog(c)).rejects.toThrow(/twice/)
    expect(await new TripService(db, 'other').catalog()).not.toEqual(await svc.catalog())
  })
})
