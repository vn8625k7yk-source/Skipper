/**
 * Vessel certificates and services (survey, liferaft, HRU, EPIRB, medicine chest...).
 * Skippers and owners photo a new one, the app reads the type and dates, they check
 * them, and it can replace the old one of the same type. Expiries feed the alerts.
 * Stored in vessel_certificates (migration 0005); photos in the private vessel-certs bucket.
 */

export const VESSEL_CERT_TYPES: [name: string, category: string][] = [
  ['Fishing Vessel Certificate (MCA survey)', 'Survey'],
  ['Liferaft service', 'LSA'],
  ['HRU (liferaft hydrostatic release)', 'LSA'],
  ['EPIRB battery', 'LSA'],
  ['EPIRB registration', 'LSA'],
  ['Lifejackets service', 'LSA'],
  ['Medicine chest inspection', 'Medical'],
  ['Fire extinguishers', 'FFE'],
  ['Fixed fire system', 'FFE'],
  ['Ship radio licence (Ofcom)', 'Radio'],
  ['Hull and machinery insurance', 'Insurance'],
  ['P&I insurance', 'Insurance'],
  ['Fishing licence', 'Licence'],
]

export interface VesselCert {
  id: string
  name: string
  category: string
  issued_on: string | null // YYYY-MM-DD
  expires_on: string       // YYYY-MM-DD, expiry or next service due
}

export const categoryOf = (name: string) =>
  VESSEL_CERT_TYPES.find(([n]) => n.toLowerCase() === name.trim().toLowerCase())?.[1] ?? 'Other'

/** Certificates of the same type that a new one replaces (names compared ignoring case). */
export const replacedBy = (certs: VesselCert[], name: string) =>
  certs.filter(c => c.name.trim().toLowerCase() === name.trim().toLowerCase())

/** Checks a certificate before saving; returns a message for the skipper, or null if it is fine. */
export function checkCert(c: { name: string; issued_on: string | null; expires_on: string | null }) {
  if (!c.name.trim()) return 'Choose or type the certificate name'
  if (!c.expires_on) return 'Enter the expiry or next due date'
  if (c.issued_on && c.expires_on < c.issued_on) return 'The expiry date is before the issue date'
  return null
}

const DAY = 86_400_000
/** Certificates expired or due within `days`, soonest first, with days left (negative once expired). */
export function dueSoon(certs: VesselCert[], days = 45, at = Date.now()) {
  const today = Date.parse(new Date(at).toISOString().slice(0, 10))
  return certs
    .map(c => ({ ...c, days_left: Math.round((Date.parse(c.expires_on) - today) / DAY) }))
    .filter(c => c.days_left <= days)
    .sort((a, b) => a.days_left - b.days_left)
}
