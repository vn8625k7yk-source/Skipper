// Skipper service worker: keeps the app and the chart working with no signal at sea.
// - App files: network first, cached copy when offline.
// - Map tiles (OpenFreeMap, OpenSeaMap): cache first. Tiles seen while online, and
//   areas saved with "Save chart for offline", are kept in skipper-tiles-v1.
const APP_CACHE = 'skipper-app-v1'
const TILE_CACHE = 'skipper-tiles-v1'
const TILE_HOSTS = ['tiles.openfreemap.org', 'tiles.openseamap.org']
const MAX_BROWSED_TILES = 20000

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP_CACHE).then(c => c.addAll(['/', '/coastline/uk-land.geojson', '/manifest.webmanifest', '/icon.svg'])).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => { e.waitUntil(self.clients.claim()) })

let browsed = 0
self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)

  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(caches.open(TILE_CACHE).then(async cache => {
      const hit = await cache.match(req.url)
      if (hit) return hit
      try {
        const res = await fetch(req)
        // keep tiles seen while online too, up to a limit
        if (res.ok && browsed++ < MAX_BROWSED_TILES) cache.put(req.url, res.clone())
        return res
      } catch {
        return new Response('', { status: 504 })
      }
    }))
    return
  }

  // same-origin app files; Supabase and other APIs go straight to the network
  if (url.origin === self.location.origin) {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) caches.open(APP_CACHE).then(c => c.put(req, res.clone()))
      return res
    }).catch(async () => (await caches.match(req)) || (req.mode === 'navigate' ? caches.match('/') : Response.error())))
  }
})
