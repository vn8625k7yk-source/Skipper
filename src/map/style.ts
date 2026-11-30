import type { StyleSpecification } from 'maplibre-gl'

/** Open map sources. None need an API key. */
export const OPENFREEMAP_TILEJSON = 'https://tiles.openfreemap.org/planet'
export const OPENFREEMAP_GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf'
export const OPENSEAMAP_TILES = 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png'
/** Built into the app, so the coast always draws even with no signal. Natural Earth 1:10m (public domain). */
export const COASTLINE_URL = '/coastline/uk-land.geojson'

/** Hosts whose tiles the service worker keeps for use at sea. */
export const TILE_HOSTS = ['tiles.openfreemap.org', 'tiles.openseamap.org']

export const COLORS = {
  sea: '#0a1d33',
  shallow: '#0f2a47',
  land: '#22344a',
  coast: '#5a7ea3',
  label: '#c3d3e4',
  halo: '#071526',
}

/**
 * Dark wheelhouse chart, layered bottom to top:
 * 1. navy sea, 2. built-in coastline (works offline),
 * 3. OpenStreetMap detail from OpenFreeMap (harbours, rivers, piers, place names),
 * 4. OpenSeaMap seamarks (buoys, lights, beacons) from zoom 9.
 * Not for navigation: the skipper still uses the approved chart plotter.
 */
export function chartStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: OPENFREEMAP_GLYPHS,
    sources: {
      coast: { type: 'geojson', data: COASTLINE_URL, attribution: 'Coastline © Natural Earth' },
      osm: { type: 'vector', url: OPENFREEMAP_TILEJSON, attribution: '© OpenStreetMap contributors · OpenFreeMap' },
      seamarks: {
        type: 'raster', tiles: [OPENSEAMAP_TILES], tileSize: 256, minzoom: 6, maxzoom: 18,
        attribution: '© OpenSeaMap contributors',
      },
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': COLORS.sea } },
      // offline coast
      { id: 'coast-land', type: 'fill', source: 'coast', paint: { 'fill-color': COLORS.land } },
      { id: 'coast-line', type: 'line', source: 'coast', paint: { 'line-color': COLORS.coast, 'line-width': 0.8 }, maxzoom: 10 },
      // OpenStreetMap detail drawn over it when tiles are available
      { id: 'osm-land', type: 'fill', source: 'osm', 'source-layer': 'landcover', paint: { 'fill-color': COLORS.land } },
      { id: 'osm-landuse', type: 'fill', source: 'osm', 'source-layer': 'landuse', paint: { 'fill-color': COLORS.land } },
      { id: 'osm-water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': COLORS.sea } },
      { id: 'osm-coast', type: 'line', source: 'osm', 'source-layer': 'water', minzoom: 9, paint: { 'line-color': COLORS.coast, 'line-width': 1 } },
      { id: 'osm-rivers', type: 'line', source: 'osm', 'source-layer': 'waterway', minzoom: 9, paint: { 'line-color': COLORS.shallow, 'line-width': 1 } },
      { id: 'osm-piers', type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom: 12,
        filter: ['==', ['get', 'class'], 'pier'], paint: { 'line-color': COLORS.coast, 'line-width': 2 } },
      { id: 'osm-places', type: 'symbol', source: 'osm', 'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village', 'island']]],
        layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
        paint: { 'text-color': COLORS.label, 'text-halo-color': COLORS.halo, 'text-halo-width': 1.2 } },
      // buoys, lights and beacons
      { id: 'seamarks', type: 'raster', source: 'seamarks', minzoom: 9 },
    ],
  }
}
