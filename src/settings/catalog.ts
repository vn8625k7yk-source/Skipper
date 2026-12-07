/**
 * The skipper's own lists, edited on the Settings page: species (box or basket,
 * kg per unit, in use) each with its own grades and £/kg, markets (price as a % of
 * the usual price) and cost categories. Stored per vessel (migration 0006); these
 * are the starting set for a new boat.
 */

export type Unit = 'box' | 'basket'
export interface GradeSetting { name: string; price_per_kg: number }
export interface SpeciesSetting { name: string; unit: Unit; kg_per_unit: number; in_use: boolean; grades: GradeSetting[] }
export interface PctSetting { name: string; pct: number }
export interface Catalog { species: SpeciesSetting[]; markets: PctSetting[]; cost_categories: string[] }

/** Species offered in the pick-list on the Settings page. */
export const SPECIES_LIBRARY = ['Cod', 'Haddock', 'Whiting', 'Saithe', 'Hake', 'Monkfish', 'Megrim', 'Lemon sole', 'Witch', 'Plaice', 'Dab', 'Ling',
  'Tusk', 'Pollack', 'Catfish', 'Redfish', 'Skate / ray', 'Dogfish', 'Halibut', 'Turbot', 'Brill', 'Gurnard', 'John Dory', 'Squid', 'Nephrops',
  'Herring', 'Mackerel', 'Scallops', 'Crab', 'Lobster']

/** Market grades the skipper uses for these species (Stewart, 7 Dec 2026). Others start as A, B, C. */
export const GRADE_SETS: Record<string, string[]> = {
  Cod: ['Sprag', 'Med', 'Big', 'Small', 'Baby', 'Robbie'],
  Haddock: ['Pinger', 'Good Seed', 'Seed', 'Chipper', 'Metro', 'Round'],
}

/** Starting grades for a species: its own set at the usual price, or A/B/C at 115/100/80%. */
export function defaultGrades(species: string, usualPrice: number): GradeSetting[] {
  const set = GRADE_SETS[species]
  if (set) return set.map(name => ({ name, price_per_kg: usualPrice }))
  return ([['A', 1.15], ['B', 1], ['C', 0.8]] as const).map(([name, x]) => ({ name, price_per_kg: Math.round(usualPrice * x * 100) / 100 }))
}

const sp = (name: string, price: number, unit: Unit = 'box', kg = unit === 'box' ? 40 : 25): SpeciesSetting =>
  ({ name, unit, kg_per_unit: kg, in_use: true, grades: defaultGrades(name, price) })

export const DEFAULT_CATALOG: Catalog = {
  species: [sp('Nephrops', 8.2, 'basket'), sp('Hake', 3.6), sp('Cod', 3.45), sp('Haddock', 2.5), sp('Monkfish', 6.8),
    sp('Megrim', 4.3), sp('Whiting', 1.9), sp('Saithe', 1.6), sp('Plaice', 2.1), sp('Squid', 7.0)],
  markets: [{ name: 'Peterhead', pct: 100 }, { name: 'Fraserburgh', pct: 97 }, { name: 'Scrabster', pct: 94 }],
  cost_categories: ['Ice', 'Harbour dues', 'Landing fees', 'Repairs', 'Gear & nets', 'Food & provisions', 'Other'],
}

const firstDuplicate = (names: string[]) => {
  const seen = new Set<string>()
  for (const n of names) { const k = n.trim().toLowerCase(); if (seen.has(k)) return n.trim(); seen.add(k) }
  return null
}

/** Checks the Settings page before saving; returns a message for the skipper, or null if fine. */
export function checkCatalog(c: Catalog) {
  if (c.species.some(s => !s.name.trim())) return 'Every species needs a name'
  const d = firstDuplicate(c.species.map(s => s.name)); if (d) return `${d} is listed twice`
  if (!c.species.some(s => s.in_use)) return 'Keep at least one species in use'
  if (c.species.some(s => !(s.kg_per_unit > 0))) return 'Check the kg per box or basket for each species'
  for (const s of c.species) {
    if (!s.grades.length) return `${s.name} needs at least one grade`
    if (s.grades.some(g => !g.name.trim())) return `Every ${s.name} grade needs a name`
    if (s.grades.some(g => !(g.price_per_kg >= 0))) return `Put a £/kg on every ${s.name} grade`
    const dg = firstDuplicate(s.grades.map(g => g.name)); if (dg) return `${s.name}: ${dg} is listed twice`
  }
  if (!c.markets.length) return 'Keep at least one market'
  if (c.markets.some(x => !x.name.trim() || !(x.pct >= 0 && x.pct <= 300))) return 'Every market needs a name and a % from 0 to 300'
  const dm = firstDuplicate(c.markets.map(x => x.name)); if (dm) return `${dm} is listed twice`
  if (!c.cost_categories.length || c.cost_categories.some(x => !x.trim())) return 'Cost categories need names'
  return null
}

/** Species shown in Add catch: the ones in use, in the skipper's order. */
export const speciesInUse = (c: Catalog) => c.species.filter(s => s.in_use)

/** Grades offered in Add catch for a species. */
export const gradesFor = (c: Catalog, species: string) => c.species.find(s => s.name === species)?.grades ?? []

/** Estimated £/kg for a species and grade at a market; null if either is unknown. */
export function priceFor(c: Catalog, species: string, grade: string, market: string) {
  const g = gradesFor(c, species).find(x => x.name === grade)
  if (!g) return null
  const m = c.markets.find(x => x.name === market)?.pct ?? 100
  return Math.round(g.price_per_kg * m) / 100
}
