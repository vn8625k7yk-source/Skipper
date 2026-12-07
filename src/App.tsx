import { useEffect, useMemo, useState } from 'react'
import { liveQuery } from 'dexie'
import { Gps, type GpsState } from './gps/sources'
import { formatPosition, type LatLon } from './gps/geo'
import { SkipperDB, uuid, type Tow, type Trip } from './db/local'
import { TripService } from './trips/trips'
import { DEFAULT_PORTS } from './trips/ports'
import { currentSegment, modeTotals, type ActivitySegment } from './trips/activity'
import { OBSTRUCTION_KINDS, nearObstructions, type Obstruction } from './trips/obstructions'
import { SettingsPage } from './settings/SettingsPage'
import { defaultLayers, pickYear, showTrip, towsToShow, tripYears, tripsInYear, type ChartLayers } from './map/layers'
import { ChartView } from './map/ChartView'
import { conditionsAt } from './conditions/conditions'
import { pushOutbox, supabase } from './sync/sync'

const db = new SkipperDB()
const gps = new Gps()

function localVesselId() {
  const fromEnv = import.meta.env.VITE_VESSEL_ID as string | undefined
  if (fromEnv) return fromEnv
  try {
    let id = localStorage.getItem('skipper.vessel')
    if (!id) { id = uuid(); localStorage.setItem('skipper.vessel', id) }
    return id
  } catch { return 'local-vessel' }
}

function useLive<T>(query: () => Promise<T>, deps: unknown[], initial: T): T {
  const [v, setV] = useState<T>(initial)
  useEffect(() => { const sub = liveQuery(query).subscribe({ next: setV, error: console.error }); return () => sub.unsubscribe() }, deps) // eslint-disable-line
  return v
}

const hm = (ms: number) => `${Math.floor(ms / 3600e3)}h ${String(Math.floor(ms % 3600e3 / 60e3)).padStart(2, '0')}m`

export function App() {
  const vesselId = useMemo(localVesselId, [])
  const svc = useMemo(() => new TripService(db, vesselId), [vesselId])
  const [g, setG] = useState<GpsState>(gps.state)
  const [baud, setBaud] = useState(4800)
  const [port, setPort] = useState('Peterhead')
  const [newPort, setNewPort] = useState<string | null>(null)
  const [follow, setFollow] = useState(true)
  const [msg, setMsg] = useState<string | null>(null)
  const [showRaw, setShowRaw] = useState(false)
  const [now, setNow] = useState(Date.now())
  const [layers, setLayersState] = useState<ChartLayers>(() => { try { return { ...defaultLayers(), ...JSON.parse(localStorage.getItem('skipper-layers') ?? '{}') } } catch { return defaultLayers() } })
  const setLayers = (l: ChartLayers) => { setLayersState(l); try { localStorage.setItem('skipper-layers', JSON.stringify(l)) } catch { /* private window */ } }
  const [page, setPage] = useState<'wheel' | 'settings'>('wheel')
  const [editObs, setEditObs] = useState<Obstruction | null>(null)
  const [sureDelete, setSureDelete] = useState(false)

  useEffect(() => gps.subscribe(setG), [])
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(id) }, [msg])
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id) }, [])
  useEffect(() => { if (g.fix) svc.onFix(g.fix).catch(e => setMsg(e.message)) }, [g.fix, svc])

  const trip = useLive<Trip | undefined>(() => svc.activeTrip(), [svc], undefined)
  const tows = useLive<Tow[]>(() => (trip ? svc.towsFor(trip.id) : Promise.resolve([])), [trip?.id], [])
  const liveTow = tows.find(t => t.haul_at === null) ?? null
  const liveTrack = useLive<LatLon[]>(async () => {
    if (!liveTow) return []
    const ps = await db.positions.where('[vessel_id+at]').between([vesselId, liveTow.shoot_at], [vesselId, Infinity]).toArray()
    return [liveTow.shoot_position, ...ps.map(p => [p.lat, p.lon] as LatLon)]
  }, [liveTow?.id], [])
  const queued = useLive(() => db.outbox.count(), [], 0)
  const ports = useLive<string[]>(() => svc.ports(), [svc], DEFAULT_PORTS)
  const activity = useLive<ActivitySegment[]>(() => (trip ? svc.activityFor(trip.id) : Promise.resolve([])), [trip?.id], [])
  const mode = currentSegment(activity)
  const obstructions = useLive<Obstruction[]>(() => svc.obstructions(), [svc], [])
  const history = useLive(() => svc.history(), [svc], { trips: [] as Trip[], tows: [] as Tow[] })
  const chartTows = towsToShow(history.tows, history.trips, layers)

  // try to upload every minute when online
  useEffect(() => {
    const go = () => pushOutbox(db).then(r => r.error && supabase && setMsg(`Upload paused: ${r.error}`)).catch(() => {})
    const id = setInterval(go, 60_000); window.addEventListener('online', go)
    return () => { clearInterval(id); window.removeEventListener('online', go) }
  }, [])

  const run = (f: () => Promise<unknown>, ok?: string) => f().then(() => ok && setMsg(ok)).catch(e => setMsg(e.message))
  const fix = g.fix
  // the simulator runs on its own fast clock
  const clock = g.source === 'simulator' && fix ? fix.at : now
  const fixAge = fix && g.source !== 'simulator' ? Math.round((now - fix.at) / 1000) : null
  const stale = fixAge !== null && fixAge > 10
  const tideNow = conditionsAt(clock)
  const split = modeTotals(activity, clock)
  const towFasts = liveTow ? obstructions.filter(o => o.tow_id === liveTow.id) : []
  const warnings = fix ? nearObstructions([fix.lat, fix.lon], obstructions, undefined, towFasts.map(o => o.id)).slice(0, 2) : []
  const openObs = (o: Obstruction) => { setEditObs({ ...o }); setSureDelete(false) }
  const obsEditor = editObs && (
    <form className="card obscard" onSubmit={e => { e.preventDefault(); run(async () => { await svc.updateObstruction(editObs); setEditObs(null); setMsg(`${editObs.name.trim()} saved`) }) }}>
      <div className="row"><span className="label">⚠ Obstruction · {new Date(editObs.marked_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        <button type="button" className="ghost small" onClick={() => setEditObs(null)}>Close</button></div>
      <p className="sub">{formatPosition(editObs.lat, editObs.lon)}. <strong>Tap the chart to move the marker</strong> to where the gear came fast.</p>
      <div className="field"><label htmlFor="ob-name">Name</label><input id="ob-name" value={editObs.name} maxLength={60} onChange={e => setEditObs({ ...editObs, name: e.target.value })} /></div>
      <div className="field"><label htmlFor="ob-kind">What is it</label>
        <select id="ob-kind" value={editObs.kind} onChange={e => setEditObs({ ...editObs, kind: e.target.value as Obstruction['kind'] })}>{OBSTRUCTION_KINDS.map(k => <option key={k}>{k}</option>)}</select></div>
      <div className="field"><label htmlFor="ob-depth">Depth</label><input id="ob-depth" placeholder="e.g. 62 fm" value={editObs.depth ?? ''} onChange={e => setEditObs({ ...editObs, depth: e.target.value || null })} /></div>
      <div className="field"><label htmlFor="ob-dmg">Damage to gear</label><input id="ob-dmg" placeholder="e.g. lost a door, torn belly" value={editObs.damage ?? ''} onChange={e => setEditObs({ ...editObs, damage: e.target.value || null })} /></div>
      <div className="field"><label htmlFor="ob-notes">Notes</label><textarea id="ob-notes" rows={3} placeholder="How you came free, what to avoid next time" value={editObs.notes ?? ''} onChange={e => setEditObs({ ...editObs, notes: e.target.value || null })} /></div>
      <div className="row gap"><button className="primary" type="submit">Save</button>
        <button type="button" className="danger small" onClick={() => { if (!sureDelete) { setSureDelete(true); return } run(async () => { await svc.deleteObstruction(editObs.id); setEditObs(null); setMsg('Obstruction deleted') }) }}>{sureDelete ? 'Tap again to delete' : 'Delete'}</button></div>
    </form>
  )

  const portPicker = (id: string, label: string) => (
    <div className="field"><label htmlFor={id}>{label}</label>
      <select id={id} value={newPort != null ? '__new' : port} onChange={e => { if (e.target.value === '__new') setNewPort(''); else { setNewPort(null); setPort(e.target.value) } }}>
        {ports.map(p => <option key={p}>{p}</option>)}
        <option value="__new">+ Add new port…</option>
      </select>
      {newPort != null && (
        <form className="row gap" onSubmit={e => { e.preventDefault(); run(async () => { const name = await svc.addPort(newPort); setPort(name); setNewPort(null); setMsg(`${name} is on your port list`) }) }}>
          <input aria-label="New port name" placeholder="Port name, e.g. Lerwick" value={newPort} onChange={e => setNewPort(e.target.value)} autoFocus maxLength={40} />
          <button type="submit">Add port</button>
        </form>
      )}
    </div>
  )

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><b>Skipper</b><span>BlueView · the digital wheelhouse</span></div>
        <div className="status">
          <span className={`pill ${mode?.mode === 'steaming' ? 'steam' : trip ? 'sea' : ''}`}>{trip ? `${mode?.mode === 'fishing' ? 'Fishing' : 'Steaming'} · ${hm(clock - (mode?.started_at ?? trip.started_at))} · trip ${trip.number}` : 'In port'}</span>
          {liveTow && <span className="pill tow">Towing · tow {liveTow.number}</span>}
          <button className="ghost small" onClick={() => setPage(page === 'settings' ? 'wheel' : 'settings')}>{page === 'settings' ? 'Wheelhouse' : 'Settings'}</button>
        </div>
      </header>

      {page === 'settings' ? <main className="settingsmain"><SettingsPage svc={svc} onDone={m => setMsg(m)} /></main> : <main className="wheel">
        <section className="chartwrap">
          <ChartView fix={fix} tows={chartTows} liveTow={liveTow ? { ...liveTow, track: liveTrack } : null} follow={follow}
            obstructions={layers.obstructions ? obstructions : obstructions.filter(o => o.id === editObs?.id)} selectedObstruction={editObs?.id ?? null}
            onObstructionClick={id => { const o = obstructions.find(x => x.id === id); if (o) openObs(o) }}
            onMapClick={editObs ? (lat, lon) => setEditObs({ ...editObs, lat, lon }) : undefined} />
          <div className="hud mono">
            {fix ? <>{formatPosition(fix.lat, fix.lon)}<br />SOG {fix.sog?.toFixed(1) ?? '–'} kn · COG {fix.cog != null ? String(Math.round(fix.cog)).padStart(3, '0') + '°' : '–'}</> : 'No GPS fix'}
            {g.quality && <><br />{g.quality.satellites} sats{g.quality.hdop != null && ` · HDOP ${g.quality.hdop}`}</>}
            {stale && <><br /><span className="bad">Fix {fixAge}s old</span></>}
            <br /><span className="accent">{tideNow.tide_label}</span> · {tideNow.moon_phase}
          </div>
          <div className="chartlayers">
            <button className={`small ${layers.tows ? 'on' : ''}`} aria-pressed={layers.tows} onClick={() => setLayers({ ...layers, tows: !layers.tows })}>Tows {layers.tows ? 'on' : 'off'}</button>
            <label>Year <select value={String(layers.year)} disabled={!layers.tows} onChange={e => setLayers(pickYear(layers, e.target.value === 'all' ? 'all' : +e.target.value))}>
              <option value="all">All years</option>{tripYears(history.trips).map(y => <option key={y} value={y}>{y}</option>)}</select></label>
            <label>Trip <select value={layers.trip} disabled={!layers.tows} onChange={e => setLayers({ ...layers, trip: e.target.value })}>
              <option value="all">All trips</option>{tripsInYear(history.trips, layers.year).map(t => <option key={t.id} value={t.id}>Trip {t.number} · {new Date(t.started_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: layers.year === 'all' ? 'numeric' : undefined })}{t.ended_at ? '' : ' (now)'}</option>)}</select></label>
            <span className="sub">{chartTows.filter(t => t.haul_at).length} tows</span>
            <button className={`small ${layers.obstructions ? 'on' : ''}`} aria-pressed={layers.obstructions} onClick={() => setLayers({ ...layers, obstructions: !layers.obstructions })}>Fasteners {layers.obstructions ? 'on' : 'off'}</button>
          </div>
          <label className="follow"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} /> Follow boat</label>
        </section>

        <aside className="side">
          {obsEditor}
          {warnings.map(w => <p key={w.o.id} className="warn">⚠ {w.o.name} ({w.o.kind}) {w.nm.toFixed(1)} nm away</p>)}
          {trip ? (
            liveTow ? (
              <div className="card towstat">
                <div className="row"><span className="label">Tow {liveTow.number} in the water</span><span className="mono accent">{hm(clock - liveTow.shoot_at)}</span></div>
                <p className="sub">Shot {new Date(liveTow.shoot_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} at {formatPosition(...liveTow.shoot_position)}</p>
                {liveTow.shoot_conditions && <p className="sub">{liveTow.shoot_conditions.tide_label} · {liveTow.shoot_conditions.days_since_springs} days since springs, {liveTow.shoot_conditions.days_since_neaps} since neaps</p>}
                {towFasts.map(o => (
                  <p key={o.id} className="warn">Came fast {new Date(o.marked_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                    {o.freed_at ? ` · free after ${hm(o.freed_at - o.marked_at)}` : <> <button className="small" onClick={() => run(() => svc.freed(o.id, clock), 'Logged: came free')}>We're free</button></>}</p>
                ))}
                <div className="fasthaul">
                  <button className="fast" disabled={!fix} onClick={() => run(async () => { const o = await svc.fast(fix!); openObs(o); setMsg('Fast marked on the chart. Edit the details when you can.') })}>Fast</button>
                  <button className="haul" disabled={!fix} onClick={() => run(() => svc.haul(fix!), `Tow ${liveTow.number} hauled`)}>Haul</button>
                </div>
              </div>
            ) : (
              <button className="shoot" disabled={!fix} onClick={() => run(() => svc.shoot(fix!), `Tow ${tows.length + 1} shot`)}>Shoot</button>
            )
          ) : (
            <div className="card">
              <span className="label">New trip</span>
              {portPicker('dep', 'Departure port')}
              <button className="primary" disabled={newPort != null} onClick={() => run(async () => { const t = await svc.startTrip({ departurePort: port, at: clock }); setLayers(showTrip(layers, t)) }, 'Trip started. Safe fishing.')}>Start trip</button>
            </div>
          )}

          {trip && (
            <div className="card">
              <div className="row"><span className="label">Trip {trip.number} · {hm(clock - trip.started_at)}</span><span className="label">{tows.length} tows</span></div>
              <ul className="list">
                {tows.map(t => (
                  <li key={t.id} className="item">
                    <span>Tow {t.number}</span>
                    <span className="mono">{t.haul_at ? `${hm(t.haul_at - t.shoot_at)} · ${t.distance_nm?.toFixed(1)} nm · ${t.speed_kn?.toFixed(1)} kn` : 'in the water'}</span>
                  </li>
                ))}
              </ul>
              <p className="sub">Steaming {hm(split.steamingMs)} · {split.steamLitres} L est. · Fishing {hm(split.fishingMs)} · {split.fishLitres} L est.</p>
              {!liveTow && portPicker('land', 'Landing port')}
              {!liveTow && <button className="danger" disabled={newPort != null} onClick={() => run(() => svc.endTrip(port, clock), 'Trip ended')}>End trip</button>}
            </div>
          )}

          <div className="card">
            <div className="row"><span className="label">GPS</span><span className={`dot ${g.connected && fix && !stale ? 'ok' : g.connected ? 'warn' : 'off'}`} aria-hidden /></div>
            <p className="sub">{g.connected ? `Connected: ${({ serial: 'USB GPS', device: 'this device', simulator: 'simulator' } as const)[g.source!]}` : 'Not connected'}</p>
            <div className="row gap">
              <select aria-label="Baud rate" value={baud} onChange={e => setBaud(+e.target.value)}>
                {[4800, 9600, 38400].map(b => <option key={b} value={b}>{b} baud</option>)}
              </select>
              <button onClick={() => gps.startSerial(baud)} disabled={!Gps.serialSupported()}>Connect USB GPS</button>
            </div>
            {!Gps.serialSupported() && <p className="sub">USB GPS needs Chrome or Edge on a computer.</p>}
            <div className="row gap">
              <button className="ghost" onClick={() => gps.startDevice()}>Use this device</button>
              <button className="ghost" onClick={() => gps.startSimulator()}>Simulator</button>
              {g.connected && <button className="ghost" onClick={() => gps.stop()}>Disconnect</button>}
            </div>
            {g.error && <p className="bad">{g.error}</p>}
            {g.source === 'serial' && <button className="link" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'Hide' : 'Show'} raw NMEA</button>}
            {showRaw && <pre className="raw">{g.raw.join('\n') || 'Waiting for data… If nothing arrives, try another baud rate.'}</pre>}
          </div>

          <div className="card">
            <div className="row"><span className="label">Cloud sync</span><span className="mono">{queued} waiting</span></div>
            <p className="sub">{supabase ? 'Uploads automatically when online.' : 'Not set up yet. Everything is kept on this computer.'}</p>
            {supabase && <button className="ghost" onClick={() => run(async () => { const r = await pushOutbox(db); if (r.error) throw new Error(r.error); setMsg(`Uploaded ${r.sent}`) })}>Sync now</button>}
          </div>
          {fix && !liveTow && <button className="link" onClick={() => run(async () => openObs(await svc.markObstruction({ lat: fix.lat, lon: fix.lon }, null, clock)))}>Mark an obstruction here</button>}
        </aside>
      </main>}
      {msg && <div className="toast" role="status" onClick={() => setMsg(null)}>{msg}</div>}
    </div>
  )
}
