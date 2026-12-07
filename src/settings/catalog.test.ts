import { describe, expect, it } from 'vitest'
import { DEFAULT_CATALOG, checkCatalog, defaultGrades, gradesFor, priceFor, speciesInUse, type Catalog } from './catalog'

const copy = (): Catalog => structuredClone(DEFAULT_CATALOG)

describe('skipper settings', () => {
  it('starts with a valid set, with the Cod and Haddock market grades', () => {
    expect(checkCatalog(DEFAULT_CATALOG)).toBeNull()
    expect(gradesFor(DEFAULT_CATALOG, 'Cod').map(g => g.name)).toEqual(['Sprag', 'Med', 'Big', 'Small', 'Baby', 'Robbie'])
    expect(gradesFor(DEFAULT_CATALOG, 'Haddock').map(g => g.name)).toEqual(['Pinger', 'Good Seed', 'Seed', 'Chipper', 'Metro', 'Round'])
    expect(defaultGrades('Lemon sole', 10).map(g => [g.name, g.price_per_kg])).toEqual([['A', 11.5], ['B', 10], ['C', 8]])
  })

  it('prices by species grade and market', () => {
    const c = copy(); gradesFor(c, 'Cod')[0].price_per_kg = 4.8
    expect(priceFor(c, 'Cod', 'Sprag', 'Peterhead')).toBe(4.8)
    expect(priceFor(c, 'Cod', 'Sprag', 'Scrabster')).toBe(4.51)
    expect(priceFor(c, 'Hake', 'A', 'Peterhead')).toBe(4.14)
    expect(priceFor(c, 'Cod', 'A', 'Peterhead')).toBeNull()
  })

  it('hides species not in use, keeping the rest in order', () => {
    const c = copy(); c.species[9].in_use = false
    c.species.push({ name: 'Lemon sole', unit: 'box', kg_per_unit: 35, in_use: true, grades: defaultGrades('Lemon sole', 9.4) })
    expect(speciesInUse(c).map(s => s.name).slice(-2)).toEqual(['Plaice', 'Lemon sole'])
    expect(checkCatalog(c)).toBeNull()
  })

  it('catches mistakes before saving', () => {
    const bad = (f: (c: Catalog) => void) => { const c = copy(); f(c); return checkCatalog(c) }
    expect(bad(c => { c.species[1].name = ' nephrops' })).toMatch(/twice/)
    expect(bad(c => { c.species[0].name = '' })).toMatch(/name/)
    expect(bad(c => c.species.forEach(s => (s.in_use = false)))).toMatch(/at least one species/)
    expect(bad(c => { c.species[2].kg_per_unit = 0 })).toMatch(/kg/)
    expect(bad(c => { c.species[2].grades = [] })).toMatch(/Cod needs at least one grade/)
    expect(bad(c => { c.species[3].grades[1].name = 'pinger' })).toMatch(/Haddock: pinger is listed twice/)
    expect(bad(c => { c.species[3].grades[0].price_per_kg = NaN })).toMatch(/£\/kg/)
    expect(bad(c => { c.markets[0].pct = 500 })).toMatch(/0 to 300/)
    expect(bad(c => { c.cost_categories.push(' ') })).toMatch(/Cost/)
  })
})
