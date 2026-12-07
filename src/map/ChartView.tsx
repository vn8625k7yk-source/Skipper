import { useEffect, useRef, useState } from 'react'
import maplibregl, { type GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Fix } from '../gps/nmea'
import type { Tow } from '../db/local'
import type { Obstruction } from '../trips/obstructions'
import type { LatLon } from '../gps/geo'
import { chartStyle, OPENFREEMAP_TILEJSON, OPENSEAMAP_TILES } from './style'
import { deepestZoomWithin, saveArea, vectorTileTemplate, type SaveProgress } from './offline'

/**
 * Live chart: built-in coastline (always works), OpenStreetMap detail and
 * OpenSeaMap buoys and lights when tiles are available, then the tows and the boat.
 * "Save chart for offline" keeps the tiles for the area on screen for use at sea.
 */
const line = (coords: LatLon[]) => coords.map(([lat, lon]) => [lon, lat])

export function ChartView({ fix, tows, liveTow, follow, obstructions = [], selectedObstruction = null, onObstructionClick, onMapClick }: {
  fix: Fix | null; tows: Tow[]; liveTow: Tow | null; follow: boolean
  obstructions?: Obstruction[]; selectedObstruction?: string | null
  onObstructionClick?: (id: string) => void; onMapClick?: (lat: number, lon: number) => void
}) {
  const handlers = useRef({ onObstructionClick, onMapClick })
  handlers.current = { onObstructionClick, onMapClick }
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
      // obstructions: a small red ring with an x, and its name
      m.addSource('obs', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      m.addLayer({ id: 'obs', type: 'circle', source: 'obs', paint: {
        'circle-radius': ['case', ['get', 'sel'], 7, 5], 'circle-color': 'rgba(255,107,107,0.18)',
        'circle-stroke-color': '#ff6b6b', 'circle-stroke-width': ['case', ['get', 'sel'], 2, 1.5] } })
      m.addLayer({ id: 'obs-x', type: 'symbol', source: 'obs', layout: { 'text-field': '×', 'text-size': 12, 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'text-color': '#ff6b6b' } })
      m.addLayer({ id: 'obs-name', type: 'symbol', source: 'obs', layout: { 'text-field': ['get', 'name'], 'text-size': 10, 'text-anchor': 'left', 'text-offset': [0.9, 0], 'text-optional': true }, paint: { 'text-color': '#ffb4b4', 'text-halo-color': '#071526', 'text-halo-width': 1 } })
      m.on('click', e => {
        const hit = m.queryRenderedFeatures([[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]], { layers: ['obs'] })[0]
        if (hit) handlers.current.onObstructionClick?.(String(hit.properties.id))
        else handlers.current.onMapClick?.(e.lngLat.lat, e.lngLat.lng)
      })
      m.on('mouseenter', 'obs', () => { m.getCanvas().style.cursor = 'pointer' })
      m.on('mouseleave', 'obs', () => { m.getCanvas().style.cursor = '' })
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

  // obstructions
  useEffect(() => {
    const m = map.current
    if (!m) return
    const draw = () => {
      if (!ready.current) return
      ;(m.getSource('obs') as GeoJSONSource).setData({
        type: 'FeatureCollection',
        features: obstructions.map(o => ({ type: 'Feature', properties: { id: o.id, name: o.name, sel: o.id === selectedObstruction }, geometry: { type: 'Point', coordinates: [o.lon, o.lat] } })),
      })
    }
    draw()
    m.on('skipper:data', draw)
    return () => { m.off('skipper:data', draw) }
  }, [obstructions, selectedObstruction])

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
