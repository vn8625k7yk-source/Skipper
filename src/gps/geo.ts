export type LatLon = [lat: number, lon: number]

const R_NM = 3440.065

/** Great-circle distance in nautical miles. */
export function distanceNm(a: LatLon, b: LatLon): number {
  const r = Math.PI / 180
  const dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(x)))
}

/** Initial bearing a → b, degrees true 0–360. */
export function bearing(a: LatLon, b: LatLon): number {
  const r = Math.PI / 180
  const y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r)
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r)
  return (Math.atan2(y, x) / r + 360) % 360
}

export function trackLengthNm(track: LatLon[]): number {
  let d = 0
  for (let i = 1; i < track.length; i++) d += distanceNm(track[i - 1], track[i])
  return d
}

/** 57°30.12'N 001°47.10'W */
export function formatPosition(lat: number, lon: number): string {
  const f = (v: number, w: number, p: string, n: string) => {
    const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60
    return `${String(d).padStart(w, '0')}°${m.toFixed(2).padStart(5, '0')}'${v >= 0 ? p : n}`
  }
  return `${f(lat, 2, 'N', 'S')} ${f(lon, 3, 'E', 'W')}`
}
