import { useEffect, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Fix } from '../gps/nmea'
import type { Tow } from '../db/local'
import type { LatLon } from '../gps/geo'
import { chartStyle, OPENFREEMAP_TILEJSON, OPENSEAMAP_TILES } from './style'
import { deepestZoomWithin, saveArea, vectorTileTemplate, type SaveProgress } from './offline'

/**
 * Live chart: built-in coastline (always works), OpenStreetMap detail and
 * OpenSeaMap buoys and lights when tiles are available, then the tows and the boat.
 * "Save chart for offline" keeps the tiles for the area on screen for use at sea.
 */
const line = (coords: LatLon[]) => coords.map(([lat, lon]) => [lon, lat])

export function ChartView({ fix, tows, liveTow, follow }: { fix: Fix | null; tows: Tow[]; liveTow: Tow | null; follow: boolean }) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const boat = useRef<maplibregl.Marker | null>(null)
  const ready = useRef(false)

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style: chartStyle(), center: [-1.2, 57.8], zoom: 7.5, maxZoom: 16, attributionControl: { compact: true } })
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'top-right')
    m.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-left')
    m.on('load', () => {
      m.addSource('tows', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      m.addSource('live', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      m.addLayer({ id: 'tows', type: 'line', source: 'tows', paint: { 'line-color': '#4fd18b', 'line-width': 3, 'line-opacity': 0.9 }, layout: { 'line-cap': 'round' } })
      m.addLayer({ id: 'live', type: 'line', source: 'live', paint: { 'line-color': '#f2b53a', 'line-width': 3, 'line-dasharray': [2, 1.5] } })
      ready.current = true
      m.fire('skipper:data')
    })
    const icon = document.createElement('div')
    icon.className = 'boat'
    icon.innerHTML = '<svg viewBox="-12 -12 24 24" width="28" height="28"><circle r="11" fill="rgba(242,181,58,.18)"/><path d="M0,-9 L6,7 L0,3 L-6,7 Z" fill="#f2b53a" stroke="#071526" stroke-width="1"/></svg>'
    boat.current = new maplibregl.Marker({ element: icon, rotationAlignment: 'map' })
    map.current = m
    return () => { m.remove(); map.current = null; ready.current = false }
  }, [])

  // own boat
  useEffect(() => {
    const m = map.current, b = boat.current
    if (!m || !b || !fix) return
    b.setLngLat([fix.lon, fix.lat]).setRotation(fix.cog ?? 0)
    if (!b.getElement().isConnected) b.addTo(m)
    if (follow) m.easeTo({ center: [fix.lon, fix.lat], duration: 600 })
  }, [fix, follow])

  // tows and the tow in the water
  useEffect(() => {
    const m = map.current
    if (!m) return
    const draw = () => {
      if (!ready.current) return
      ;(m.getSource('tows') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: tows.filter(t => t.haul_at && t.track.length > 1).map(t => ({
          type: 'Feature', properties: { n: t.number }, geometry: { type: 'LineString', coordinates: line(t.track) },
        })),
      })
      const liveCoords = liveTow && fix ? [...line(liveTow.track), [fix.lon, fix.lat]] : []
      ;(m.getSource('live') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: liveCoords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: liveCoords } }] : [],
      })
    }
    draw()
    m.on('skipper:data', draw)
    return () => { m.off('skipper:data', draw) }
  }, [tows, liveTow, fix])

  // save the area on screen for use at sea with no signal
  const [saving, setSaving] = useState<SaveProgress | null>(null)
  const [saveMsg, setSaveMsg] = useState('')
  const saveOffline = async () => {
    const m = map.current
    if (!m || saving) return
    if (!('caches' in window)) { setSaveMsg('This browser cannot save charts'); return }
    const b = m.getBounds()
    const area = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() }
    const minZoom = Math.max(5, Math.floor(m.getZoom()) - 1)
    // templates for both tile layers, so the limit is shared between them
    const maxZoom = deepestZoomWithin(area, minZoom, 2000)
    try {
      setSaveMsg('')
      setSaving({ done: 0, total: 1, failed: 0 })
      const vector = await vectorTileTemplate(OPENFREEMAP_TILEJSON)
      const r = await saveArea([vector, OPENSEAMAP_TILES], area, minZoom, maxZoom, setSaving)
      setSaveMsg(r.failed ? `Saved, but ${r.failed} tiles failed. Try again on better Wi-Fi.` : `Chart saved for this area (zoom ${minZoom} to ${maxZoom})`)
    } catch (e) {
      setSaveMsg(`Could not save the chart: ${(e as Error).message}`)
    } finally {
      setSaving(null)
    }
  }

  return (
    <>
      <div ref={el} className="chart" role="region" aria-label="Chart" />
      <div className="offline">
        <button className="small" onClick={saveOffline} disabled={!!saving}>
          {saving ? `Saving chart ${Math.round((100 * saving.done) / saving.total)}%` : 'Save chart for offline'}
        </button>
        {saveMsg && <span className="sub">{saveMsg}</span>}
      </div>
    </>
  )
}
