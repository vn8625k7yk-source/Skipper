import { LineSplitter, parseSentence, type Fix, type FixQuality } from './nmea'
import { distanceNm, bearing, type LatLon } from './geo'

export type SourceKind = 'serial' | 'device' | 'simulator'

export interface GpsState {
  source: SourceKind | null
  connected: boolean
  fix: Fix | null
  quality: FixQuality | null
  /** Last raw NMEA lines, newest last (serial only), for the diagnostics panel. */
  raw: string[]
  error: string | null
}

type Listener = (s: GpsState) => void

/** Single GPS feed for the app. Exactly one source runs at a time. */
export class Gps {
  state: GpsState = { source: null, connected: false, fix: null, quality: null, raw: [], error: null }
  private listeners = new Set<Listener>()
  private stopCurrent: (() => Promise<void> | void) | null = null

  subscribe(fn: Listener) { this.listeners.add(fn); fn(this.state); return () => { this.listeners.delete(fn) } }
  private set(patch: Partial<GpsState>) { this.state = { ...this.state, ...patch }; this.listeners.forEach(l => l(this.state)) }

  async stop() {
    const s = this.stopCurrent; this.stopCurrent = null
    if (s) await s()
    this.set({ connected: false, source: null })
  }

  /** Feed one NMEA line (from serial, or a test). */
  handleLine(line: string, receivedAt = Date.now()) {
    const raw = [...this.state.raw.slice(-19), line]
    const p = parseSentence(line, receivedAt)
    if (!p) { this.set({ raw }); return }
    if (p.kind === 'rmc' && p.fix) this.set({ raw, fix: p.fix, error: null })
    else if (p.kind === 'gga') this.set({ raw, quality: p.quality, ...(p.fix && !this.state.fix ? { fix: { ...p.fix, sog: null, cog: null } } : {}) })
    else if (p.kind === 'vtg' && this.state.fix) this.set({ raw, fix: { ...this.state.fix, sog: p.sog ?? this.state.fix.sog, cog: p.cog ?? this.state.fix.cog } })
    else this.set({ raw })
  }

  static serialSupported() { return typeof navigator !== 'undefined' && 'serial' in navigator }

  /**
   * USB GPS dongle or the boat's own GPS through a serial-to-USB adapter.
   * Chrome / Edge on desktop only (Web Serial). Most marine GPS talk 4800 baud;
   * many USB dongles use 9600.
   */
  async startSerial(baudRate = 4800) {
    await this.stop()
    if (!Gps.serialSupported()) { this.set({ error: 'This browser cannot read USB serial. Use Chrome or Edge on the wheelhouse computer.' }); return }
    let port: SerialPort
    try { port = await navigator.serial.requestPort() } catch { this.set({ error: 'No GPS port was chosen.' }); return }
    try { await port.open({ baudRate }) } catch (e) { this.set({ error: `Could not open the port: ${(e as Error).message}` }); return }
    this.set({ source: 'serial', connected: true, error: null, raw: [], fix: null, quality: null })
    let stopped = false
    let reader: ReadableStreamDefaultReader<string> | null = null
    const decoder = new TextDecoderStream()
    const closed = port.readable!.pipeTo(decoder.writable as WritableStream<Uint8Array>).catch(() => {})
    const splitter = new LineSplitter()
    this.stopCurrent = async () => {
      stopped = true
      try { await reader?.cancel() } catch { /* already closed */ }
      await closed
      try { await port.close() } catch { /* already closed */ }
    }
    ;(async () => {
      reader = decoder.readable.getReader()
      try {
        while (!stopped) {
          const { value, done } = await reader.read()
          if (done) break
          for (const line of splitter.push(value)) this.handleLine(line)
        }
      } catch (e) {
        if (!stopped) this.set({ error: `GPS disconnected: ${(e as Error).message}`, connected: false })
      } finally { reader.releaseLock() }
    })()
  }

  /** Tablet or laptop location service: fallback when no USB GPS is attached. */
  async startDevice() {
    await this.stop()
    if (!('geolocation' in navigator)) { this.set({ error: 'This device has no location service.' }); return }
    this.set({ source: 'device', connected: true, error: null, fix: null, quality: null, raw: [] })
    let last: Fix | null = null
    const id = navigator.geolocation.watchPosition(p => {
      const here: LatLon = [p.coords.latitude, p.coords.longitude]
      let sog = p.coords.speed != null ? p.coords.speed * 1.943844 : null
      let cog = p.coords.heading ?? null
      if (last && (sog == null || cog == null)) {
        const hrs = (p.timestamp - last.at) / 3600e3
        if (hrs > 0) { sog ??= distanceNm([last.lat, last.lon], here) / hrs; cog ??= bearing([last.lat, last.lon], here) }
      }
      last = { at: p.timestamp, lat: here[0], lon: here[1], sog, cog }
      this.set({ fix: last, error: null })
    }, e => this.set({ error: e.message }), { enableHighAccuracy: true, maximumAge: 0 })
    this.stopCurrent = () => navigator.geolocation.clearWatch(id)
  }

  /** Generates real NMEA sentences for a boat towing at ~3 kn, to test without hardware. */
  async startSimulator(start: LatLon = [57.99, -0.95], heading = 70, knots = 3.1) {
    await this.stop()
    this.set({ source: 'simulator', connected: true, error: null, fix: null, quality: null, raw: [] })
    // Runs a virtual clock 60x faster than real time so tows build up quickly;
    // the fixes carry the virtual time, so durations and speeds stay consistent.
    const realStart = Date.now()
    let pos = start, hdg = heading, t = realStart
    const tick = () => {
      const now = realStart + (Date.now() - realStart) * 60, hrs = (now - t) / 3600e3
      t = now
      hdg = (hdg + (Math.random() - 0.5) * 4 + 360) % 360
      const r = Math.PI / 180, nm = knots * hrs
      pos = [pos[0] + Math.cos(hdg * r) * nm / 60, pos[1] + Math.sin(hdg * r) * nm / 60 / Math.cos(pos[0] * r)]
      for (const line of simulatedSentences(pos, knots, hdg, now)) this.handleLine(line, now)
    }
    tick()
    const id = setInterval(tick, 1000)
    this.stopCurrent = () => clearInterval(id)
  }
}

export function simulatedSentences([lat, lon]: LatLon, sog: number, cog: number, at: number): string[] {
  const d = new Date(at)
  const p2 = (n: number) => String(n).padStart(2, '0')
  const time = `${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}.00`
  const date = `${p2(d.getUTCDate())}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCFullYear() % 100)}`
  const dm = (v: number, w: number) => { const a = Math.abs(v), deg = Math.floor(a); return `${String(deg).padStart(w, '0')}${((a - deg) * 60).toFixed(4).padStart(7, '0')}` }
  const sum = (b: string) => { let s = 0; for (const c of b) s ^= c.charCodeAt(0); return `$${b}*${s.toString(16).toUpperCase().padStart(2, '0')}` }
  const la = `${dm(lat, 2)},${lat >= 0 ? 'N' : 'S'}`, lo = `${dm(lon, 3)},${lon >= 0 ? 'E' : 'W'}`
  return [
    sum(`GPRMC,${time},A,${la},${lo},${sog.toFixed(1)},${cog.toFixed(1)},${date},,,A`),
    sum(`GPGGA,${time},${la},${lo},1,09,0.9,10.0,M,50.0,M,,`),
  ]
}
