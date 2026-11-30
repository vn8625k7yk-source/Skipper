import { describe, expect, it } from 'vitest'
import { deepestZoomWithin, latToTileY, lonToTileX, tilesForBounds, tileUrl, MAX_TILES } from './offline'
import { chartStyle, COASTLINE_URL } from './style'
import { readFileSync } from 'node:fs'

const fishing = { west: -2.3, south: 57.3, east: 0.8, north: 58.55 } // off Peterhead and Fraserburgh

describe('offline chart tiles', () => {
  it('finds the standard slippy-map tile for Peterhead', () => {
    // Peterhead 57.503N 1.785W at zoom 10
    expect(lonToTileX(-1.785, 10)).toBe(506)
    expect(latToTileY(57.503, 10)).toBe(311)
  })

  it('covers the area at every zoom without gaps', () => {
    const t = tilesForBounds(fishing, 6, 8)
    for (const z of [6, 7, 8]) {
      const at = t.filter(x => x.z === z)
      const xs = new Set(at.map(x => x.x)), ys = new Set(at.map(x => x.y))
      expect(at.length).toBe(xs.size * ys.size)
    }
    expect(t.filter(x => x.z === 6).length).toBe(2) // the area crosses the Greenwich meridian
  })

  it('keeps a save under the tile limit', () => {
    const z = deepestZoomWithin(fishing, 6)
    expect(tilesForBounds(fishing, 6, z).length).toBeLessThanOrEqual(MAX_TILES)
    expect(z).toBeGreaterThanOrEqual(9)
    expect(z).toBeLessThanOrEqual(13)
  })

  it('fills in tile addresses', () => {
    expect(tileUrl('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { z: 10, x: 506, y: 315 }))
      .toBe('https://tiles.openseamap.org/seamark/10/506/315.png')
  })
})

describe('chart style', () => {
  it('draws the built-in coastline under the OpenStreetMap layers, with seamarks on top', () => {
    const ids = chartStyle().layers.map(l => l.id)
    expect(ids.indexOf('coast-land')).toBeLessThan(ids.indexOf('osm-land'))
    expect(ids.at(-1)).toBe('seamarks')
  })

  it('ships a coastline that covers Scotland', () => {
    const g = JSON.parse(readFileSync('public' + COASTLINE_URL, 'utf8'))
    const pts: number[][] = g.features.flatMap((f: any) => f.geometry.coordinates.flat(2))
    const lons = pts.map(p => p[0]), lats = pts.map(p => p[1])
    expect(Math.min(...lons)).toBeLessThan(-7)
    expect(Math.max(...lats)).toBeGreaterThan(60.5) // Shetland
  })
})
