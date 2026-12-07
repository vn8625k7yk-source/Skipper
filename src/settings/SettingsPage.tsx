import { useEffect, useState } from 'react'
import type { TripService } from '../trips/trips'
import { SPECIES_LIBRARY, checkCatalog, defaultGrades, type Catalog } from './catalog'

/** Skipper's Settings page: species, grades, markets and cost categories. Nothing changes until Save. */
export function SettingsPage({ svc, onDone }: { svc: TripService; onDone: (msg: string) => void }) {
  const [saved, setSaved] = useState<Catalog | null>(null)
  const [c, setC] = useState<Catalog | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { svc.catalog().then(x => { setSaved(x); setC(structuredClone(x)) }) }, [svc])
  if (!c || !saved) return <div className="card"><p className="sub">Loading settings…</p></div>

  const change = (f: (d: Catalog) => void) => setC(prev => { const d = structuredClone(prev!); f(d); return d })
  const save = async () => {
    const e = checkCatalog(c); setErr(e); if (e) return
    try { await svc.saveCatalog(c); setSaved(structuredClone(c)); onDone('Settings saved') } catch (x) { setErr((x as Error).message) }
  }
  const markets = (
    <div className="card">
      <span className="label">Markets</span>
      <p className="sub">Price as a % of your usual price.</p>
      {c.markets.map((g, i) => (
        <div className="row gap" key={i}>
          <input aria-label="Market name" value={g.name} maxLength={30} onChange={e => change(d => { d.markets[i].name = e.target.value })} />
          <input aria-label="Price %" type="number" min={0} max={300} className="num" value={g.pct} onChange={e => change(d => { d.markets[i].pct = +e.target.value })} /> %
          <button className="ghost small" aria-label={`Remove ${g.name}`} onClick={() => change(d => { d.markets.splice(i, 1) })}>✕</button>
        </div>
      ))}
      <button className="small" onClick={() => change(d => { d.markets.push({ name: '', pct: 100 }) })}>+ Add market</button>
    </div>
  )
  // picking a species from the list with no grades yet fills in its usual grades
  const pickSpecies = (i: number, name: string) => change(d => {
    const s = d.species[i]; s.name = name
    if (!s.grades.length && SPECIES_LIBRARY.includes(name)) s.grades = defaultGrades(name, 0)
  })

  return (
    <div className="settings">
      <div className="row"><h1>Settings</h1>
        <div className="row gap">
          <button className="ghost" onClick={() => { setC(structuredClone(saved)); setErr(null) }}>Undo changes</button>
          <button className="primary" onClick={save}>Save settings</button>
        </div>
      </div>
      {err && <p className="bad" role="alert">{err}</p>}
      <div className="card">
        <span className="label">Species and grades</span>
        <p className="sub">Pick a species from the list or type your own. Each has its own grades and £/kg, used in Add catch. Untick "In use" to hide a species without losing its history.</p>
        <datalist id="sp-lib">{SPECIES_LIBRARY.map(n => <option key={n} value={n} />)}</datalist>
        {c.species.map((s, i) => (
          <div key={i} className={`spblock ${s.in_use ? '' : 'off'}`}>
            <div className="row gap">
              <input aria-label="Species" list="sp-lib" placeholder="Choose or type a species" value={s.name} maxLength={30} onChange={e => pickSpecies(i, e.target.value)} />
              <select aria-label="Unit" value={s.unit} onChange={e => change(d => { d.species[i].unit = e.target.value as 'box' | 'basket' })}><option value="box">Box</option><option value="basket">Basket</option></select>
              <input aria-label="kg per unit" className="num" type="number" min={1} step={0.5} value={s.kg_per_unit} onChange={e => change(d => { d.species[i].kg_per_unit = +e.target.value })} /> kg
              <label className="sub"><input type="checkbox" checked={s.in_use} onChange={e => change(d => { d.species[i].in_use = e.target.checked })} /> In use</label>
              <button className="ghost small" aria-label={`Remove ${s.name}`} onClick={() => change(d => { d.species.splice(i, 1) })}>✕</button>
            </div>
            <div className="gradechips">
              {s.grades.map((g, j) => (
                <span className="gchip" key={j}>
                  <input aria-label="Grade" value={g.name} maxLength={20} onChange={e => change(d => { d.species[i].grades[j].name = e.target.value })} />
                  £<input aria-label="£ per kg" type="number" min={0} step={0.05} value={g.price_per_kg} onChange={e => change(d => { d.species[i].grades[j].price_per_kg = +e.target.value })} />
                  <button className="ghost small" aria-label={`Remove grade ${g.name}`} onClick={() => change(d => { d.species[i].grades.splice(j, 1) })}>✕</button>
                </span>
              ))}
              <button className="small" onClick={() => change(d => { const gs = d.species[i].grades; gs.push({ name: '', price_per_kg: gs.at(-1)?.price_per_kg ?? 0 }) })}>+ Grade</button>
            </div>
          </div>
        ))}
        <button className="small" onClick={() => change(d => { d.species.push({ name: '', unit: 'box', kg_per_unit: 40, in_use: true, grades: [] }) })}>+ Add species</button>
      </div>
      {markets}
      <div className="card">
        <span className="label">Cost categories</span>
        {c.cost_categories.map((x, i) => (
          <div className="row gap" key={i}>
            <input aria-label="Category" value={x} maxLength={30} onChange={e => change(d => { d.cost_categories[i] = e.target.value })} />
            <button className="ghost small" aria-label={`Remove ${x}`} onClick={() => change(d => { d.cost_categories.splice(i, 1) })}>✕</button>
          </div>
        ))}
        <button className="small" onClick={() => change(d => { d.cost_categories.push('') })}>+ Add category</button>
      </div>
    </div>
  )
}
