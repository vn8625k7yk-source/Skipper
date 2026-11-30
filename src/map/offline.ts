/**
 * "Save chart for offline": before sailing, fetch the map tiles for the area on
 * screen into the browser cache. The service worker (public/sw.js) then serves
 * them at sea with no signal. Same cache name as the service worker.
 */
export const TILE_CACHE = 'skipper-tiles-v1'
/** Keep a save polite to the free tile servers and quick on harbour Wi-Fi. */
export const MAX_TILES = 4000

export interface Bounds { west: number; south: number; east: number; north: number }
export interface TileXYZ { z: number; x: number; y: number }

export function lonToTileX(lon: number, z: number) {
  return Math.floor(((lon + 180) / 360) * 2 ** z)
}
export function latToTileY(lat: number, z: number) {
  const r = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
}

/** Every tile covering the area at each zoom from minZoom to maxZoom. */
export function tilesForBounds(b: Bounds, minZoom: number, maxZoom: number): TileXYZ[] {
  const out: TileXYZ[] = []
  for (let z = minZoom; z <= maxZoom; z++) {
    const max = 2 ** z - 1
    const x0 = Math.max(0, lonToTileX(b.west, z)), x1 = Math.min(max, lonToTileX(b.east, z))
    const y0 = Math.max(0, latToTileY(b.north, z)), y1 = Math.min(max, latToTileY(b.south, z))
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y })
  }
  return out
}

/** Highest zoom that keeps the save under MAX_TILES per tile layer (never above 13). */
export function deepestZoomWithin(b: Bounds, minZoom: number, limit = MAX_TILES, cap = 13) {
  let z = minZoom
  while (z < cap && tilesForBounds(b, minZoom, z + 1).length <= limit) z++
  return z
}

export function tileUrl(template: string, t: TileXYZ) {
  return template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y))
}

export interface SaveProgress { done: number; total: number; failed: number }

/**
 * Download every tile for the given templates and area into the tile cache.
 * Tiles already saved are skipped. Runs a few requests at a time.
 */
export async function saveArea(
  templates: string[], b: Bounds, minZoom: number, maxZoom: number,
  onProgress: (p: SaveProgress) => void, signal?: AbortSignal,
): Promise<SaveProgress> {
  const tiles = tilesForBounds(b, minZoom, maxZoom)
  const urls = templates.flatMap(t => tiles.map(xyz => tileUrl(t, xyz)))
  const cache = await caches.open(TILE_CACHE)
  const p: SaveProgress = { done: 0, total: urls.length, failed: 0 }
  let next = 0
  const worker = async () => {
    while (next < urls.length && !signal?.aborted) {
      const url = urls[next++]
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { mode: 'cors', signal })
          // 404 = no tile there (e.g. open sea with no seamarks); that's fine
          if (r.ok) await cache.put(url, r)
          else if (r.status !== 404) p.failed++
        }
      } catch { p.failed++ }
      p.done++
      if (p.done % 20 === 0 || p.done === p.total) onProgress({ ...p })
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  onProgress({ ...p })
  return p
}

/** The vector tile URL template from OpenFreeMap's TileJSON (it carries a version in the path). */
export async function vectorTileTemplate(tilejsonUrl: string): Promise<string> {
  const j = await (await fetch(tilejsonUrl)).json()
  if (!Array.isArray(j.tiles) || !j.tiles[0]) throw new Error('Map server gave no tile address')
  return j.tiles[0] as string
}
