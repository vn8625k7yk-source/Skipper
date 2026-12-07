import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { SkipperDB } from '../db/local'
import { TripService } from '../trips/trips'
import { pushOutbox, toRemote } from './sync'

function fakeClient(failOn?: string) {
  const calls: { table: string; rows: any[]; onConflict?: string }[] = []
  return {
    calls,
    from: (table: string) => ({
      upsert: async (rows: any[], o: { onConflict: string }) => {
        calls.push({ table, rows, onConflict: o.onConflict })
        return { error: table === failOn ? { message: 'offline' } : null }
      },
      delete: () => ({
        in: async (_col: string, ids: string[]) => {
          calls.push({ table: `${table}:delete`, rows: ids })
          return { error: table === failOn ? { message: 'offline' } : null }
        },
      }),
    }),
  }
}

const T0 = Date.UTC(2026, 10, 30, 6)

describe('outbox upload', () => {
  it('maps a tow to the database shape', () => {
    const row = toRemote({ table: 'tows', op: 'upsert', queued_at: 0, attempts: 0,
      row: { id: 'a', shoot_at: T0, haul_at: null, shoot_position: [57.9, -0.9], haul_position: null, track: [[57.9, -0.9]] } })
    expect(row).toMatchObject({ shoot_lat: 57.9, shoot_lon: -0.9, haul_lat: null, shoot_at: '2026-11-30T06:00:00.000Z' })
    expect(row).not.toHaveProperty('shoot_position')
  })

  it('maps steaming/fishing and added ports', () => {
    expect(toRemote({ table: 'trip_activity', op: 'upsert', queued_at: 0, attempts: 0, row: { id: 'a', started_at: T0, ended_at: null, mode: 'steaming' } }))
      .toMatchObject({ started_at: '2026-11-30T06:00:00.000Z', ended_at: null })
    expect(toRemote({ table: 'vessel_ports', op: 'upsert', queued_at: 0, attempts: 0, row: { id: 'p', name: 'Lerwick', added_at: T0 } }))
      .toEqual({ id: 'p', name: 'Lerwick', added_at: '2026-11-30T06:00:00.000Z' })
  })

  it('sends trips before tows, keeps only the latest version of a row, and empties the outbox', async () => {
    const db = new SkipperDB(`t-${Math.random()}`)
    const svc = new TripService(db, 'v1')
    await svc.startTrip({ at: T0 })
    await svc.shoot({ at: T0 + 60e3, lat: 57.9, lon: -0.9, sog: 3, cog: 60 })
    await svc.haul({ at: T0 + 3600e3, lat: 57.95, lon: -0.85, sog: 3, cog: 60 })
    const client = fakeClient()
    const res = await pushOutbox(db, client as any)
    expect(res.left).toBe(0)
    expect(client.calls.map(c => c.table)).toEqual(['trips', 'tows', 'trip_activity', 'positions'])
    const acts = client.calls.find(c => c.table === 'trip_activity')!.rows
    expect(acts.map(a => [a.mode, a.ended_at])).toEqual([['steaming', '2026-11-30T06:01:00.000Z'], ['fishing', null]])
    const tows = client.calls.find(c => c.table === 'tows')!.rows
    expect(tows).toHaveLength(1)
    expect(tows[0].haul_lat).toBe(57.95)
  })

  it('keeps the queue and counts attempts when upload fails', async () => {
    const db = new SkipperDB(`t-${Math.random()}`)
    await new TripService(db, 'v1').startTrip({ at: T0 })
    const res = await pushOutbox(db, fakeClient('trips') as any)
    expect(res.error).toBe('offline')
    expect(res.left).toBe(2) // the trip and its first steaming segment
    expect((await db.outbox.toArray()).find(i => i.table === 'trips')!.attempts).toBe(1)
  })

  it('sends obstructions and settings, and deletes in order', async () => {
    const db = new SkipperDB(`t-${Math.random()}`)
    const svc = new TripService(db, 'v1')
    await svc.startTrip({ at: T0 })
    await svc.shoot({ at: T0 + 60e3, lat: 57.9, lon: -0.9, sog: 3, cog: 60 })
    const o = await svc.fast({ at: T0 + 600e3, lat: 57.91, lon: -0.9, sog: 0.5, cog: 60 })
    const c = await svc.catalog(); c.species[0].grades.push({ name: 'D', price_per_kg: 5 }); await svc.saveCatalog(c)
    const gone = await svc.markObstruction({ lat: 58, lon: -1 })
    await svc.deleteObstruction(gone.id)
    const client = fakeClient()
    await pushOutbox(db, client as any)
    const tables = client.calls.map(x => x.table)
    expect(tables.indexOf('vessel_catalog')).toBeLessThan(tables.indexOf('trips'))
    expect(tables.slice(-3, -1)).toEqual(['obstructions', 'obstructions:delete'])
    const sentObs = client.calls.find(x => x.table === 'obstructions')!.rows
    expect(sentObs.map(r => r.id)).toEqual([o.id, gone.id])
    expect(sentObs[0].marked_at).toBe('2026-11-30T06:10:00.000Z')
    expect(client.calls.find(x => x.table === 'obstructions:delete')!.rows).toEqual([gone.id])
    expect(await db.outbox.count()).toBe(0)
  })
})
