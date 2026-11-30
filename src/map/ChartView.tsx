import { useEffect, useRef } from 'react'
import maplibregl, { type GeoJSONSource, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Fix } from '../gps/nmea'
import type { Tow } from '../db/local'
import type { LatLon } from '../gps/geo'

/**
 * Dark marine chart: OpenFreeMap vector land/water (no key needed) with the
 * OpenSeaMap seamark overlay. If the tiles can't load (no signal), the navy
 * background, own track and tows still draw. Offline tile caching is a follow-up.
 */
const style: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    base: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    seamarks: { type: 'raster', tiles: ['https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 18,
      attribution: '© OpenSeaMap contributors' },
  },
  layers: [
    { id: 'sea', type: 'background', paint: { 'background-color': '#0a1d33' } },
    { id: 'land', type: 'fill', source: 'base', 'source-layer': 'landcover', paint: { 'fill-color': '#22344a' } },
    { id: 'landuse', type: 'fill', source: 'base', 'source-layer': 'landuse', paint: { 'fill-color': '#22344a' } },
    { id: 'water', type: 'fill', source: 'base', 'source-layer': 'water', paint: { 'fill-color': '#0a1d33' } },
    { id: 'coast', type: 'line', source: 'base', 'source-layer': 'water', paint: { 'line-color': '#3a5677', 'line-width': 0.8 } },
    { id: 'places', type: 'symbol', source: 'base', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
      paint: { 'text-color': '#c3d3e4', 'text-halo-color': '#071526', 'text-halo-width': 1.2 } },
    { id: 'seamarks', type: 'raster', source: 'seamarks', minzoom: 9 },
  ],
}

const line = (coords: LatLon[]) => coords.map(([lat, lon]) => [lon, lat])

export function ChartView({ fix, tows, liveTow, follow }: { fix: Fix | null; tows: Tow[]; liveTow: Tow | null; follow: boolean }) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<maplibregl.Map | null>(null)
  const boat = useRef<maplibregl.Marker | null>(null)
  const ready = useRef(false)

  useEffect(() => {
    const m = new maplibregl.Map({ container: el.current!, style, center: [-1.2, 57.8], zoom: 7.5, attributionControl: { compact: true } })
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

  return <div ref={el} className="chart" role="region" aria-label="Chart" />
}
