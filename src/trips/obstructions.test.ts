import { describe, expect, it } from 'vitest'
import { checkObstruction, nearObstructions, type Obstruction } from './obstructions'

const ob = (id: string, lat: number, lon: number): Obstruction => ({ id, vessel_id: 'v', lat, lon, kind: 'Wreck', name: id, depth: null, damage: null, notes: null, trip_id: null, tow_id: null, marked_at: 0, freed_at: null, marked_by: null })

describe('obstructions', () => {
  const list = [ob('far', 57.7, -1.2), ob('near', 57.578, -1.215), ob('nearer', 57.575, -1.23)]
  it('finds those within a mile, nearest first', () => {
    expect(nearObstructions([57.57, -1.23], list).map(x => x.o.id)).toEqual(['nearer', 'near'])
    expect(nearObstructions([57.57, -1.23], list, 1, ['nearer']).map(x => x.o.id)).toEqual(['near'])
  })
  it('checks edits', () => {
    expect(checkObstruction({ ...ob('a', 57, -1), name: ' ' })).toMatch(/name/)
    expect(checkObstruction({ ...ob('a', 99, -1) })).toMatch(/position/)
    expect(checkObstruction(ob('a', 57, -1))).toBeNull()
  })
})
