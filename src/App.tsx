import { useEffect, useMemo, useState } from 'react'
import { liveQuery } from 'dexie'
import { Gps, type GpsState } from './gps/sources'
import { formatPosition, type LatLon } from './gps/geo'
import { SkipperDB, uuid, type Tow, type Trip } from './db/local'
import { TripService } from './trips/trips'
import { DEFAULT_PORTS } from './trips/ports'
import { currentSegment, modeTotals, type ActivitySegment } from './trips/activity'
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
        </div>
      </header>

      <main className="wheel">
        <section className="chartwrap">
          <ChartView fix={fix} tows={tows} liveTow={liveTow ? { ...liveTow, track: liveTrack } : null} follow={follow} />
          <div className="hud mono">
            {fix ? <>{formatPosition(fix.lat, fix.lon)}<br />SOG {fix.sog?.toFixed(1) ?? '–'} kn · COG {fix.cog != null ? String(Math.round(fix.cog)).padStart(3, '0') + '°' : '–'}</> : 'No GPS fix'}
            {g.quality && <><br />{g.quality.satellites} sats{g.quality.hdop != null && ` · HDOP ${g.quality.hdop}`}</>}
            {stale && <><br /><span className="bad">Fix {fixAge}s old</span></>}
            <br /><span className="accent">{tideNow.tide_label}</span> · {tideNow.moon_phase}
          </div>
          <label className="follow"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} /> Follow boat</label>
        </section>

        <aside className="side">
          {trip ? (
            liveTow ? (
              <div className="card towstat">
                <div className="row"><span className="label">Tow {liveTow.number} in the water</span><span className="mono accent">{hm(clock - liveTow.shoot_at)}</span></div>
                <p className="sub">Shot {new Date(liveTow.shoot_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} at {formatPosition(...liveTow.shoot_position)}</p>
                {liveTow.shoot_conditions && <p className="sub">{liveTow.shoot_conditions.tide_label} · {liveTow.shoot_conditions.days_since_springs} days since springs, {liveTow.shoot_conditions.days_since_neaps} since neaps</p>}
                <button className="haul" disabled={!fix} onClick={() => run(() => svc.haul(fix!), `Tow ${liveTow.number} hauled`)}>Haul</button>
              </div>
            ) : (
              <button className="shoot" disabled={!fix} onClick={() => run(() => svc.shoot(fix!), `Tow ${tows.length + 1} shot`)}>Shoot</button>
            )
          ) : (
            <div className="card">
              <span className="label">New trip</span>
              {portPicker('dep', 'Departure port')}
              <button className="primary" disabled={newPort != null} onClick={() => run(() => svc.startTrip({ departurePort: port, at: clock }), 'Trip started. Safe fishing.')}>Start trip</button>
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
        </aside>
      </main>
      {msg && <div className="toast" role="status" onClick={() => setMsg(null)}>{msg}</div>}
    </div>
  )
}
